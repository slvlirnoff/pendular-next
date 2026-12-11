/**
 * N9: the trip of one day, moved off Today (where it filled the screen) to Commute: the way that
 * matches what I hold that day, with the other ways and their price that day. Today shows it as
 * one line that links here (#commute/day/<date>).
 */
import { useState } from 'react';
import type { CompanySetup, HomeDay, HomeView } from '@pareto/parking/contract';
import { DataAge, type Freshness, formatChf, Show, spaceLabel, useI18n, useRoute } from '@pareto/parking-ui';
import type { TripsAnswer } from '@pareto/paths/types';
import { clock, heldMode, legRows, pathsLinks, matchNote, orderChips, pathsHref, tripFor, type CompareResult, type End, type HomeMode, type ShownTrip } from '../lib/home.js';
import { Chip, fmtDay, fmtDayHead } from '../lib/ui.js';
import { to } from '../lib/nav.js';

export function homeEnd(h: { address: string; location?: { lat: number; lon: number } }): End | null {
  return h.location ? { ...h.location, name: h.address } : null;
}

export function CommuteDay({ date }: { date: string }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/home', { query: { from: date, days: 1 } });
  const commute = useRoute('GET /api/me/commute', {});
  const company = useRoute('GET /api/company', {});
  return (
    <>
      <a className="me-back" href={to.today()}>
        ← {t('m.tab.today')}
      </a>
      <Show res={res}>
        {(h) => (
          <Show res={company}>
            {(co) => <DayBody h={h} co={co} date={date} pareto={commute.state === 'ok' ? commute.data.pareto : null} from={commute.state === 'ok' ? homeEnd(commute.data.employee.home) : null} />}
          </Show>
        )}
      </Show>
    </>
  );
}

function DayBody({ h, co, date, pareto, from }: { h: HomeView; co: CompanySetup; date: string; pareto: (CompareResult & Freshness) | null; from: End | null }) {
  const { t, lang } = useI18n();
  const day = h.days.find((d) => d.date === date) ?? h.days[0];
  const [mode, setMode] = useState<HomeMode | null>(null);
  const trips = useRoute('GET /api/employees/:id/trips', { params: { id: h.employee.id }, query: { date: day?.date ?? date } });
  if (!day) return <p className="pd-k">{t('m.home.noDays')}</p>;
  const held = heldMode(day.holding);
  const m = mode ?? held;
  const site = co.sites.find((s) => s.id === h.employee.siteId);
  const siteEnd: End | null = site ? { ...site.location, name: site.name } : null;
  const answer = trips.state === 'ok' ? trips.data : null;
  // A chip says the minutes of the trip shown when tapped, so the two never disagree (S-04).
  const minutesOf = (x: HomeMode, fallback: number | null) => tripFor(x, day.date, h.arriveBy, answer, pareto)?.durationMin ?? fallback;
  return (
    <>
      <header className="me-head">
        <div>
          <h1>{fmtDayHead(day.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
          <div className="pd-k">{[site?.name, t('m.arriveBy', { time: h.arriveBy })].filter(Boolean).join(' · ')}</div>
        </div>
      </header>
      <div className="me-row" role="group" aria-label={t('m.home.otherWays')}>
        {orderChips(day.chips, held).map((c) => (
          <Chip key={c.mode} on={c.mode === m} onClick={() => setMode(c.mode)}>
            {c.mode === held ? '★ ' : ''}
            {t(`m.mode.${c.mode}`)}
            {minutesOf(c.mode, c.minutes) != null ? <span className="me-chip-sub"> {t('m.leg.min', { n: minutesOf(c.mode, c.minutes)! })}</span> : null}
            {c.priceChf != null ? <span className="me-chip-sub"> · {c.priceChf === 0 ? t('m.chip.included') : formatChf(c.priceChf, lang)}</span> : null}
          </Chip>
        ))}
      </div>
      {trips.state === 'loading' ? (
        <section className="pd-card pd-k">{t('c.loading')}</section>
      ) : (
        <DayTrip key={`${day.date}-${m}`} employeeId={h.employee.id} day={day} mode={m} arriveBy={h.arriveBy} answer={answer} pareto={pareto} from={from} to={siteEnd} />
      )}
      <p className="pd-k" style={{ fontSize: 11.5 }}>{t('m.home.credit')}</p>
    </>
  );
}

/** Today's one line: the way that matches the day, its times and changes; tapping opens the day here. */
export function useTripLine(h: HomeView, day: HomeDay, pareto: CompareResult | null) {
  const trips = useRoute('GET /api/employees/:id/trips', { params: { id: h.employee.id }, query: { date: day.date } });
  const held = heldMode(day.holding);
  return { held, trip: tripFor(held, day.date, h.arriveBy, trips.state === 'ok' ? trips.data : null, pareto), loading: trips.state === 'loading' };
}

function DayTrip({ employeeId, day, mode, arriveBy, answer, pareto, from, to }: { employeeId: string; day: HomeDay; mode: HomeMode; arriveBy: string; answer: (TripsAnswer & Freshness) | null; pareto: (CompareResult & Freshness) | null; from: End | null; to: End | null }) {
  const { t, lang } = useI18n();
  const trip = tripFor(mode, day.date, arriveBy, answer, pareto);
  const note = matchNote(mode, day);
  const paths = from && to && pathsLinks(mode) ? pathsHref(lang, from, to, day.date, arriveBy, mode) : null;
  return (
    <section className="pd-card me-trip" aria-live="polite">
      {trip ? <TripView trip={trip} arriveBy={arriveBy} names={{ ...(from ? { home: from.name } : {}), ...(to ? { site: to.name } : {}) }} /> : <p className="pd-k">{t('m.trip.none')}</p>}
      <div className="me-trip-note">{t(note.key, { ...note.params, ...(note.params.space ? { space: spaceLabel(String(note.params.space), lang) } : {}), chf: typeof note.params.chf === 'number' ? formatChf(note.params.chf, lang) : '' })}</div>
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

function TripView({ trip, arriveBy, names }: { trip: ShownTrip; arriveBy: string; names: { home?: string; site?: string } }) {
  const { t } = useI18n();
  const rows = legRows(trip, arriveBy, names);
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

