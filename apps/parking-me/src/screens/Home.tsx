import { useState } from 'react';
import { FleetTodayCard } from './trips/Booking.js';
import type { CompanySetup, HomeDay, HomeView } from '@pareto/parking/contract';
import { DataAge, type Freshness, formatChf, href, Show, spaceLabel, UnreadBadge, useI18n, useRoute } from '@pareto/parking-ui';
import type { TripsAnswer } from '@pareto/paths/types';
import { companyConfigOf } from '@pareto/parking';
import { clock, dayName, heldMode, holdingText, legRows, pathsLinks, matchNote, orderChips, pathsHref, tripFor, type CompareResult, type End, type HoldLine, type HomeMode, type ShownTrip } from '../lib/home.js';
import { Chip, fmtDay, sayDay, useAct } from '../lib/ui.js';
import { CarpoolInvitations } from './Carpool.js';
import { AskDeskCard, SomethingChanged } from './DeskThread.js';
import { News } from './News.js';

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
  // Kept here, above the reloads: an action on tomorrow stays on tomorrow (A6-01).
  const [dayIx, setDayIx] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      {done ? (
        <p role="status" className="pd-card me-ok">
          {done}
        </p>
      ) : null}
      <Show res={res}>
        {(h) => (
          <Show res={company}>
            {(co) => (
              <HomeBody
                h={h}
                co={co}
                today={clock.state === 'ok' ? clock.data.now.slice(0, 10) : (h.days[0]?.date ?? '')}
                pareto={commute.state === 'ok' ? commute.data.pareto : null}
                homeEnd={commute.state === 'ok' ? homeEnd(commute.data.employee.home) : null}
                dayIx={dayIx}
                setDayIx={(i) => {
                  setDone(null);
                  setDayIx(i);
                }}
                onDone={setDone}
              />
            )}
          </Show>
        )}
      </Show>
    </>
  );
}

function homeEnd(h: { address: string; location?: { lat: number; lon: number } }): End | null {
  return h.location ? { ...h.location, name: h.address } : null;
}

function HomeBody({ h, co, today, pareto, homeEnd, dayIx, setDayIx, onDone }: { h: HomeView; co: CompanySetup; today: string; pareto: CompareResult | null; homeEnd: End | null; dayIx: number; setDayIx(i: number): void; onDone(text: string): void }) {
  const { t, lang } = useI18n();
  const [modes, setModes] = useState<Record<string, HomeMode>>({});
  const day = h.days[Math.min(dayIx, h.days.length - 1)];
  const trips = useRoute('GET /api/employees/:id/trips', { params: { id: h.employee.id }, query: { date: day?.date ?? today } });
  if (!day) return <p className="pd-k">{t('m.home.noDays')}</p>;
  const held = heldMode(day.holding);
  const mode = modes[day.date] ?? held;
  const site = co.sites.find((s) => s.id === h.employee.siteId);
  const siteEnd: End | null = site ? { ...site.location, name: site.name } : null;
  const answer = trips.state === 'ok' ? trips.data : null;
  // A chip says the minutes of the trip shown when tapped, so the two never disagree (S-04).
  const minutesOf = (m: HomeMode, fallback: number | null) => tripFor(m, day.date, h.arriveBy, answer, pareto)?.durationMin ?? fallback;
  return (
    <>
      <header className="me-head">
        <div>
          <div className="pd-k">{t('m.hello', { name: h.employee.firstName })}</div>
          <h1>{dayName(day.date, today) === 'date' ? fmtDay(day.date, lang, { weekday: 'long', day: 'numeric', month: 'short' }) : t(dayName(day.date, today) === 'today' ? 'm.todayIs' : 'm.tomorrowIs', { date: fmtDay(day.date, lang) })}</h1>
        </div>
      </header>
      <News h={h} today={today} />
      <div className="me-row" role="group" aria-label={t('m.home.day')}>
        {h.days.map((d, i) => (
          <Chip key={d.date} on={i === dayIx} onClick={() => setDayIx(i)}>
            {dayName(d.date, today) === 'today' ? t('m.today') : dayName(d.date, today) === 'tomorrow' ? t('m.tomorrow') : fmtDay(d.date, lang)}
          </Chip>
        ))}
      </div>
      <CarpoolInvitations pendingOnly />
      {/* F6: today's and tomorrow's pool vehicle, with the key box code. */}
      {(h.fleetToday ?? []).map((b) => (
        <FleetTodayCard key={b.booking.id} b={b} />
      ))}
      <Employment e={h.employee.employment} today={today} />
      <DeskWrote h={h} />
      <ToClaim n={h.tripsToClaim ?? 0} />
      <Holding day={day} co={co} today={today} />
      <div className="me-row me-scroll" role="group" aria-label={t('m.home.otherWays')}>
        {orderChips(day.chips, held).map((c) => (
          <Chip key={c.mode} on={c.mode === mode} onClick={() => setModes({ ...modes, [day.date]: c.mode })}>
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
        <DayTrip key={`${day.date}-${mode}`} employeeId={h.employee.id} day={day} mode={mode} arriveBy={h.arriveBy} answer={answer} pareto={pareto} from={homeEnd} to={siteEnd} />
      )}
      <QuickActions day={day} isToday={day.date <= today} co={co} onDone={onDone} />
      {/* P9 (M10): one entry for life events, one door to the desk. */}
      <SomethingChanged />
      <AskDeskCard />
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

/** T13: a joiner sees their first day (and the welcome survey), a leaver their last day. */
function Employment({ e, today }: { e: HomeView['employee']['employment']; today: string }) {
  const { t, lang } = useI18n();
  if (e?.to && e.to >= today) return <section className="pd-card" role="status">{t('m.emp.leavesOn', { day: fmtDay(e.to, lang, { weekday: 'long', day: 'numeric', month: 'long' }) })}</section>;
  if (e?.from && e.from > today)
    return (
      <section className="pd-card me-stack" role="status">
        <span>{t('m.emp.startsOn', { day: fmtDay(e.from, lang, { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
        <a href={href('survey')}>{t('m.emp.surveyInvite')}</a>
      </section>
    );
  return null;
}

/** F7: done trips with a refund left to claim, with a way to Claims. */
function ToClaim({ n }: { n: number }) {
  const { t } = useI18n();
  if (!n) return null;
  return (
    <a className="pd-card me-claims-note" href={href('claims')} data-testid="home-claims">
      <span>
        {t('m.cl.home', { n })} <b>{t('m.cl.homeOpen')}</b>
      </span>
    </a>
  );
}

/** T18: what the mobility desk wrote, and the requests waiting on the person, with a way to them. */
function DeskWrote({ h }: { h: HomeView }) {
  const { t } = useI18n();
  const unread = h.unreadMessages ?? 0;
  const waiting = h.waitingOnMe?.length ?? 0;
  if (!unread && !waiting) return null;
  return (
    <a className="pd-card me-msg-note" href={href('requests')}>
      <UnreadBadge n={unread} />
      <span>
        {unread ? <span>{t('m.msg.homeUnread', { n: unread })} </span> : null}
        {waiting ? <span>{t('m.msg.homeWaiting', { n: waiting })} </span> : null}
        <b>{t('m.msg.homeOpen')}</b>
      </span>
    </a>
  );
}

function Holding({ day, co, today }: { day: HomeDay; co: CompanySetup; today: string }) {
  const { t, lang } = useI18n();
  const h = day.holding;
  const cp = 'carParkId' in h ? (co.carParks.find((c) => c.id === h.carParkId)?.name ?? h.carParkId) : '';
  const st = companyConfigOf(co.company);
  const x = holdingText(day, today, st, cp);
  const say = (l: HoldLine) => t(l.key, { ...l.params, ...(l.params.space ? { space: spaceLabel(String(l.params.space), lang) } : {}), ...(typeof l.params.chf === 'number' ? { chf: formatChf(l.params.chf, lang) } : {}), ...Object.fromEntries((l.dates ?? []).map((d, i) => [`d${i}`, sayDay(d, lang)])) });
  return (
    <section className={`pd-card me-status${x.strong ? ' on' : ''}`}>
      <span>
        {say(x.main)}
        {x.sub.map((l) => (
          <span key={l.key} className="me-status-sub">
            {say(l)}
          </span>
        ))}
      </span>
      <span className="pd-pill" style={{ background: x.strong ? 'var(--accent-tint)' : 'var(--bg-alt)', color: x.strong ? 'var(--accent)' : 'var(--text-muted)' }}>
        {t(`m.holding.${x.pill}`)}
      </span>
    </section>
  );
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

/**
 * Release today's or tomorrow's space, take a release back, book the day (not today: its round ran
 * yesterday), or cancel a booking or a day asked (after a confirm). Each says what happened.
 */
function QuickActions({ day, isToday, co, onDone }: { day: HomeDay; isToday: boolean; co: CompanySetup; onDone(text: string): void }) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useAct();
  const [confirming, setConfirming] = useState(false);
  const h = day.holding;
  const when = fmtDay(day.date, lang);
  const st = companyConfigOf(co.company);
  const credit = formatChf(st.releaseCredit.chf, lang);
  const cancellable = h.kind === 'booking' || h.kind === 'requested' || h.kind === 'waitlisted';
  const cancel = () =>
    void run(
      (c) =>
        h.kind === 'booking' || ((h.kind === 'requested' || h.kind === 'waitlisted') && h.bookingId)
          ? c.call('DELETE /api/me/bookings/:id', { params: { id: (h as { bookingId: string }).bookingId } })
          : c.call('POST /api/me/requests/:id/cancel', { params: { id: (h as { requestId: string }).requestId } }),
      () => {
        setConfirming(false);
        onDone(t(h.kind === 'booking' ? 'm.done.cancelBooking' : 'm.done.cancelAsk', { day: when }));
      },
    );
  return (
    <section className="me-actions">
      {day.actions.includes('release') ? (
        <button className="pd-btn" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/releases', { body: { dates: [day.date], part: 'full' } }), () => onDone(t(st.releaseCredit.onlyWhenRebooked ? 'm.done.releaseIfRebooked' : 'm.done.release', { day: when, chf: credit })))}>
          {t('m.act.release', { day: when })}
        </button>
      ) : null}
      {day.actions.includes('undoRelease') && h.kind === 'released' ? (
        <button className="pd-btn" disabled={busy} onClick={() => void run((c) => c.call('DELETE /api/me/releases/:id', { params: { id: h.releaseId } }), () => onDone(t('m.done.undoRelease', { day: when })))}>
          {t('m.act.undoRelease')}
        </button>
      ) : null}
      {day.actions.includes('book') && !isToday ? (
        <a className="pd-btn" href={href('book', 'book', day.date)}>
          {t('m.act.book', { day: when })}
        </a>
      ) : null}
      {day.actions.includes('cancelBooking') && cancellable ? (
        confirming ? (
          <span className="me-confirm" role="alertdialog" aria-label={t('m.rq.confirmTitle')}>
            <span>{t(h.kind === 'booking' ? 'm.act.confirmCancelBooking' : 'm.act.confirmCancelAsk', { day: when })}</span>
            <span className="me-row">
              <button className="pd-btn danger" disabled={busy} onClick={cancel}>
                {t(h.kind === 'booking' ? 'm.rq.yesCancelBooking' : 'm.rq.yesCancel')}
              </button>
              <button className="pd-btn" disabled={busy} onClick={() => setConfirming(false)}>
                {t('m.rq.keep')}
              </button>
            </span>
          </span>
        ) : (
          <button className="pd-btn" disabled={busy} onClick={() => setConfirming(true)}>
            {t(h.kind === 'booking' ? 'm.act.cancelBooking' : 'm.act.cancelAsk')}
          </button>
        )
      ) : null}
      <a className="pd-btn" href={href('book', 'release')}>
        {t('m.act.otherDays')}
      </a>
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
