import { useEffect, useState } from 'react';
import { FleetTodayCard } from './trips/Booking.js';
import type { CompanySetup, HomeDay, HomeView } from '@pareto/parking/contract';
import { formatChf, Show, spaceLabel, Tabs, UnreadBadge, useI18n, useRoute } from '@pareto/parking-ui';
import { companyConfigOf } from '@pareto/parking';
import { toAnswer } from '../lib/carpool.js';
import { useModules } from '../lib/modules.js';
import { clock as hhmm, dayName, holdingText, type CompareResult, type HoldLine } from '../lib/home.js';
import { fmtDay, sayDay, useAct } from '../lib/ui.js';
import { ScreenPathProvider, to, useScreenPath } from '../lib/nav.js';
import { News } from './News.js';
import { Book } from './Book.js';
import { useTripLine } from './DayTrip.js';

/**
 * N9 Today: a card for the day (today or the next working day) with what I hold and the day's one
 * action; "Other days" is the calendar (release with a permit, book without). How I get there is
 * one line that opens the day's trip under Commute. Things waiting on me are one line each, then
 * the desk's news. Reporting a change and the desk's messages live in the Me menu.
 *
 *   #today            today          #today/next   the next working day
 *   #today/days[/<release|book>[/<date>]]   the calendar (was #book)
 */
export function TodayScreen() {
  const [, sub, ...rest] = useScreenPath();
  const res = useRoute('GET /api/me/home', { query: { days: 2 } });
  const company = useRoute('GET /api/company', {});
  const commute = useRoute('GET /api/me/commute', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const [done, setDone] = useState<string | null>(null);
  // What an action did belongs to the day it was done on.
  useEffect(() => setDone(null), [sub]);
  const days = sub === 'days';
  const dayIx = sub === 'next' ? 1 : 0;
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : res.state === 'ok' ? (res.data.days[0]?.date ?? '') : '';
  return (
    <>
      <DayTabs h={res.state === 'ok' ? res.data : null} today={today} on={days ? 'days' : String(dayIx)} />
      {days ? (
        <ScreenPathProvider path={['book', ...rest]}>
          <Book />
        </ScreenPathProvider>
      ) : (
        <>
          {done ? (
            <p role="status" className="pd-card me-ok">
              {done}
            </p>
          ) : null}
          <Show res={res}>
            {(h) => (
              <Show res={company}>
                {(co) => <TodayBody key={dayIx} h={h} co={co} today={today} now={clock.state === 'ok' ? clock.data.now : ''} dayIx={dayIx} pareto={commute.state === 'ok' ? commute.data.pareto : null} onDone={setDone} />}
              </Show>
            )}
          </Show>
        </>
      )}
    </>
  );
}

/** Today, the next working day, and the calendar: three places of one tab. */
function DayTabs({ h, today, on }: { h: HomeView | null; today: string; on: string }) {
  const { t, lang } = useI18n();
  const name = (d: string) => (dayName(d, today) === 'today' ? t('m.today') : dayName(d, today) === 'tomorrow' ? t('m.tomorrow') : fmtDay(d, lang));
  const items = [
    { id: '0', label: h?.days[0] ? name(h.days[0].date) : t('m.today'), href: to.today() },
    ...(h?.days[1] ? [{ id: '1', label: name(h.days[1].date), href: to.tomorrow() }] : []),
    { id: 'days', label: t('m.act.otherDays'), href: to.days() },
  ];
  return <Tabs items={items} value={on} label={t('m.home.day')} stretch />;
}

function TodayBody({ h, co, today, now, dayIx, pareto, onDone }: { h: HomeView; co: CompanySetup; today: string; now: string; dayIx: number; pareto: CompareResult | null; onDone(text: string | null): void }) {
  const { t, lang } = useI18n();
  const shown = h.days[Math.min(dayIx, h.days.length - 1)];
  if (!shown) return <p className="pd-k">{t('m.home.noDays')}</p>;
  // A release of today can be taken back until the leftovers time only; the API may still offer it later.
  const late = shown.date === today && now.slice(11, 16) >= companyConfigOf(co.company).leftoversUntil;
  const day: HomeDay = late ? { ...shown, actions: shown.actions.filter((a) => a !== 'undoRelease') } : shown;
  return (
    <>
      <header className="me-head">
        <h1>{fmtDay(day.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
      </header>
      <Employment e={h.employee.employment} today={today} />
      <DayCard day={day} co={co} today={today} onDone={onDone} />
      {/* F6: today's and tomorrow's pool vehicle, with the key box code. */}
      {(h.fleetToday ?? []).filter((b) => b.booking.from.slice(0, 10) === day.date).map((b) => (
        <FleetTodayCard key={b.booking.id} b={b} />
      ))}
      <TripLine h={h} day={day} pareto={pareto} />
      <WaitingOnMe h={h} />
      <News h={h} today={today} />
    </>
  );
}

/** The day: what I hold, in one sentence and its details, and the one thing to do. */
function DayCard({ day, co, today, onDone }: { day: HomeDay; co: CompanySetup; today: string; onDone(text: string | null): void }) {
  const { t, lang } = useI18n();
  const h = day.holding;
  const cp = 'carParkId' in h ? (co.carParks.find((c) => c.id === h.carParkId)?.name ?? h.carParkId) : '';
  const st = companyConfigOf(co.company);
  const x = holdingText(day, today, st, cp);
  const say = (l: HoldLine) => t(l.key, { ...l.params, ...(l.params.space ? { space: spaceLabel(String(l.params.space), lang) } : {}), ...(typeof l.params.chf === 'number' ? { chf: formatChf(l.params.chf, lang) } : {}), ...Object.fromEntries((l.dates ?? []).map((d, i) => [`d${i}`, sayDay(d, lang)])) });
  return (
    <section className={`pd-card me-daycard${x.strong ? ' on' : ''}`} aria-label={t('m.home.day')} data-testid="day-card">
      <div className="me-opt-head">
        <b>{say(x.main)}</b>
        <span className={`pd-pill me-pill${x.strong ? ' on' : ''}`}>{t(`m.holding.${x.pill}`)}</span>
      </div>
      {x.sub.map((l) => (
        <span key={l.key} className="pd-k">
          {say(l)}
        </span>
      ))}
      <QuickActions day={day} isToday={day.date <= today} co={co} onDone={(s) => onDone(s)} />
    </section>
  );
}

/** How I get there, in one line: the way that matches the day; it opens the day under Commute. */
function TripLine({ h, day, pareto }: { h: HomeView; day: HomeDay; pareto: CompareResult | null }) {
  const { t } = useI18n();
  const { held, trip, loading } = useTripLine(h, day, pareto);
  return (
    <a className="pd-card me-line" href={to.trip(day.date)} data-testid="trip-line">
      <span>
        <b>{t(`m.mode.${held}`)}</b>
        {trip ? (
          <span className="pd-k">
            {' '}
            · {hhmm(trip.departure)} → {hhmm(trip.arrival)} · {t('m.leg.min', { n: trip.durationMin })}
            {trip.changes ? ` · ${t(trip.changes === 1 ? 'm.trip.change' : 'm.trip.changes', { n: trip.changes })}` : ''}
          </span>
        ) : (
          <span className="pd-k"> · {loading ? t('c.loading') : t('m.today.otherWays')}</span>
        )}
      </span>
      <span className="me-menu-go" aria-hidden="true">
        ›
      </span>
    </a>
  );
}

/** One line per thing that waits on me, each to the place where it is done. */
function WaitingOnMe({ h }: { h: HomeView }) {
  const { t } = useI18n();
  const mods = useModules();
  const inv = useRoute('GET /api/me/carpool-invitations', {});
  const unread = h.unreadMessages ?? 0;
  const waiting = h.waitingOnMe?.length ?? 0;
  const invites = mods.carpool && inv.state === 'ok' ? toAnswer(inv.data).length : 0;
  const claims = mods.travelExpense ? (h.tripsToClaim ?? 0) : 0;
  if (!unread && !waiting && !invites && !claims) return null;
  return (
    <section className="pd-card me-lines" aria-label={t('m.today.waiting')}>
      {unread || waiting ? (
        <a className="me-line-row" href={to.requests()} data-testid="home-desk">
          <UnreadBadge n={unread} />
          <span>{[unread ? t('m.msg.homeUnread', { n: unread }) : null, waiting ? t('m.msg.homeWaiting', { n: waiting }) : null].filter(Boolean).join(' ')}</span>
          <span className="me-menu-go" aria-hidden="true">›</span>
        </a>
      ) : null}
      {invites ? (
        <a className="me-line-row" href={to.carpool()} data-testid="home-invite">
          <span>{t('m.today.invites', { n: invites })}</span>
          <span className="me-menu-go" aria-hidden="true">›</span>
        </a>
      ) : null}
      {claims ? (
        <a className="me-line-row" href={to.claims()} data-testid="home-claims">
          <span>{t('m.cl.home', { n: claims })}</span>
          <span className="me-menu-go" aria-hidden="true">›</span>
        </a>
      ) : null}
    </section>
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
        <a href={to.survey()}>{t('m.emp.surveyInvite')}</a>
      </section>
    );
  return null;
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
        <a className="pd-btn pri" href={to.days('book', day.date)}>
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
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
