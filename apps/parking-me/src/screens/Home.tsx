import { useState } from 'react';
import type { CompanySetup, HomeDay, HomeView } from '@pareto/parking/contract';
import { DataAge, formatChf, href, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { clock, dayName, heldMode, legRows, pathsLinks, matchNote, orderChips, pathsHref, tripFor, type CompareResult, type End, type HomeMode, type ShownTrip } from '../lib/home.js';
import { Chip, fmtDay, useAct } from '../lib/ui.js';

/**
 * E1: the trip for today or tomorrow that matches what the person holds that day (their space:
 * the drive; a released day or no space: bus and train), from Paths; chips to look at the other
 * ways with that day's price; quick release and book.
 */
export function Home() {
  const res = useRoute('GET /api/me/home', { query: { days: 2 } });
  const commute = useRoute('GET /api/me/commute', {});
  const company = useRoute('GET /api/company', {});
  const clock = useRoute('GET /api/demo/clock', {});
  return (
    <Show res={res}>
      {(h) => (
        <Show res={company}>
          {(co) => <HomeBody h={h} co={co} today={clock.state === 'ok' ? clock.data.now.slice(0, 10) : h.days[0]?.date ?? ''} pareto={commute.state === 'ok' ? commute.data.pareto : null} homeEnd={commute.state === 'ok' ? homeEnd(commute.data.employee.home) : null} />}
        </Show>
      )}
    </Show>
  );
}

function homeEnd(h: { address: string; location?: { lat: number; lon: number } }): End | null {
  return h.location ? { ...h.location, name: h.address } : null;
}

function HomeBody({ h, co, today, pareto, homeEnd }: { h: HomeView; co: CompanySetup; today: string; pareto: CompareResult | null; homeEnd: End | null }) {
  const { t, lang } = useI18n();
  const [dayIx, setDayIx] = useState(0);
  const [modes, setModes] = useState<Record<string, HomeMode>>({});
  const day = h.days[Math.min(dayIx, h.days.length - 1)];
  if (!day) return <p className="pd-k">{t('m.home.noDays')}</p>;
  const held = heldMode(day.holding);
  const mode = modes[day.date] ?? held;
  const site = co.sites.find((s) => s.id === h.employee.siteId);
  const siteEnd: End | null = site ? { ...site.location, name: site.name } : null;
  return (
    <>
      <header className="me-head">
        <div>
          <div className="pd-k">{t('m.hello', { name: h.employee.firstName })}</div>
          <h1>{dayName(day.date, today) === 'date' ? fmtDay(day.date, lang, { weekday: 'long', day: 'numeric', month: 'short' }) : t(dayName(day.date, today) === 'today' ? 'm.todayIs' : 'm.tomorrowIs', { date: fmtDay(day.date, lang) })}</h1>
        </div>
      </header>
      <div className="me-row" role="group" aria-label={t('m.home.day')}>
        {h.days.map((d, i) => (
          <Chip key={d.date} on={i === dayIx} onClick={() => setDayIx(i)}>
            {dayName(d.date, today) === 'today' ? t('m.today') : dayName(d.date, today) === 'tomorrow' ? t('m.tomorrow') : fmtDay(d.date, lang)}
          </Chip>
        ))}
      </div>
      <Holding day={day} co={co} />
      <div className="me-row me-scroll" role="group" aria-label={t('m.home.otherWays')}>
        {orderChips(day.chips, held).map((c) => (
          <Chip key={c.mode} on={c.mode === mode} onClick={() => setModes({ ...modes, [day.date]: c.mode })}>
            {c.mode === held ? '★ ' : ''}
            {t(`m.mode.${c.mode}`)}
            {c.minutes != null ? <span className="me-chip-sub"> {t('m.leg.min', { n: c.minutes })}</span> : null}
            {c.priceChf != null ? <span className="me-chip-sub"> · {c.priceChf === 0 ? t('m.chip.included') : formatChf(c.priceChf, lang)}</span> : null}
          </Chip>
        ))}
      </div>
      <DayTrip key={`${day.date}-${mode}`} employeeId={h.employee.id} day={day} mode={mode} arriveBy={h.arriveBy} pareto={pareto} from={homeEnd} to={siteEnd} />
      <QuickActions day={day} isToday={day.date <= today} />
      <section className="me-grid2">
        <a className="pd-card me-tile" href={href('commute')}>
          <b>{t('m.home.yearTile')}</b>
          <span className="pd-k">{t('m.home.yearTileSub')}</span>
        </a>
        <a className="pd-card me-tile" href={href('survey')}>
          <b>{t('m.survey')}</b>
          <span className="pd-k">{t('m.home.surveySub')}</span>
        </a>
      </section>
      <p className="pd-k" style={{ fontSize: 11.5 }}>{t('m.home.credit')}</p>
    </>
  );
}

function Holding({ day, co }: { day: HomeDay; co: CompanySetup }) {
  const { t } = useI18n();
  const h = day.holding;
  const cp = 'carParkId' in h ? co.carParks.find((c) => c.id === h.carParkId)?.name ?? h.carParkId : '';
  const space = 'space' in h && h.space ? h.space : '';
  const text =
    h.kind === 'space' ? t(space ? 'm.hold.space' : 'm.hold.spaceNoNumber', { space, carPark: cp })
    : h.kind === 'booking' ? t('m.hold.booking', { space: space || '–', carPark: cp })
    : h.kind === 'released' ? t('m.hold.released')
    : h.kind === 'ptSubsidy' ? t('m.hold.ptSubsidy')
    : t('m.hold.none');
  const strong = h.kind === 'space' || h.kind === 'booking';
  return (
    <section className={`pd-card me-status${strong ? ' on' : ''}`}>
      <span>{text}</span>
      <span className="pd-pill" style={{ background: strong ? 'var(--accent-tint)' : 'var(--bg-alt)', color: strong ? 'var(--accent)' : 'var(--text-muted)' }}>
        {t(`m.holding.${h.kind}`)}
      </span>
    </section>
  );
}

function DayTrip({ employeeId, day, mode, arriveBy, pareto, from, to }: { employeeId: string; day: HomeDay; mode: HomeMode; arriveBy: string; pareto: CompareResult | null; from: End | null; to: End | null }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/employees/:id/trips', { params: { id: employeeId }, query: { date: day.date } });
  if (res.state === 'loading') return <section className="pd-card pd-k">{t('c.loading')}</section>;
  const answer = res.state === 'ok' ? res.data : null;
  const trip = tripFor(mode, day.date, arriveBy, answer, pareto);
  const note = matchNote(mode, day);
  const paths = from && to && pathsLinks(mode) ? pathsHref(lang, from, to, day.date, arriveBy, mode) : null;
  return (
    <section className="pd-card me-trip" aria-live="polite">
      {trip ? <TripView trip={trip} arriveBy={arriveBy} /> : <p className="pd-k">{t('m.trip.none')}</p>}
      <div className="me-trip-note">{t(note.key, { ...note.params, chf: typeof note.params.chf === 'number' ? formatChf(note.params.chf, lang) : '' })}</div>
      <div className="me-trip-foot">
        <span className="pd-k">{trip?.source === 'pareto' ? t('m.trip.fromPareto') : t('m.trip.fromPaths')}</span>
        {paths ? (
          <a href={paths} target="_blank" rel="noreferrer">
            {t('m.trip.openPaths')}
          </a>
        ) : null}
      </div>
      {trip?.source === 'pareto' ? <DataAge employeeId={employeeId} what={['pareto']} data={pareto} style={{ marginTop: 6 }} /> : <DataAge employeeId={employeeId} what={['trips']} dates={[day.date]} data={answer} style={{ marginTop: 6 }} />}
    </section>
  );
}

function TripView({ trip, arriveBy }: { trip: ShownTrip; arriveBy: string }) {
  const { t } = useI18n();
  const rows = legRows(trip, arriveBy);
  return (
    <>
      <div className="me-trip-head">
        <span className="me-trip-span">
          {clock(trip.departure)} → {clock(trip.arrival)}
        </span>
        <span className="pd-k">
          {t('m.leg.min', { n: trip.durationMin })}
          {trip.changes ? ` · ${t(trip.changes === 1 ? 'm.trip.change' : 'm.trip.changes', { n: trip.changes })}` : ''}
        </span>
      </div>
      <ol className="me-legs">
        {rows.map((r, i) => (
          <li key={i} className={`me-leg ${r.tone}`}>
            <span className="me-leg-time">{r.time}</span>
            <span className="me-leg-line" aria-hidden="true" />
            <div>
              <div className="me-leg-title">{t(r.title.key, { ...r.title.params, mode: t(`m.legMode.${r.title.params.mode ?? ''}`) })}</div>
              {r.details.length ? <div className="pd-k">{r.details.map((d) => t(d.key, d.params)).join(' · ')}</div> : null}
              {r.cancelled ? <div className="me-alert">{t('m.leg.cancelled')}</div> : r.delay ? <div className="me-alert">{t('m.leg.delay', { n: r.delay })}</div> : null}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Release today's or tomorrow's space, take a release back, book the day (not today: its round ran yesterday), or cancel a booking. */
function QuickActions({ day, isToday }: { day: HomeDay; isToday: boolean }) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useAct();
  const h = day.holding;
  const when = fmtDay(day.date, lang);
  return (
    <section className="me-actions">
      {day.actions.includes('release') ? (
        <button className="pd-btn" disabled={busy} onClick={() => run((c) => c.call('POST /api/me/releases', { body: { dates: [day.date], part: 'full' } }))}>
          {t('m.act.release', { day: when })}
        </button>
      ) : null}
      {day.actions.includes('undoRelease') && h.kind === 'released' ? (
        <button className="pd-btn" disabled={busy} onClick={() => run((c) => c.call('DELETE /api/me/releases/:id', { params: { id: h.releaseId } }))}>
          {t('m.act.undoRelease')}
        </button>
      ) : null}
      {day.actions.includes('book') && !isToday ? (
        <a className="pd-btn" href={href('book', 'book', day.date)}>
          {t('m.act.book', { day: when })}
        </a>
      ) : null}
      {day.actions.includes('cancelBooking') && h.kind === 'booking' ? (
        <button className="pd-btn" disabled={busy} onClick={() => run((c) => c.call('DELETE /api/me/bookings/:id', { params: { id: h.bookingId } }))}>
          {t('m.act.cancelBooking')}
        </button>
      ) : null}
      <a className="pd-btn" href={href('book', 'release')}>
        {t('m.act.otherDays')}
      </a>
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
