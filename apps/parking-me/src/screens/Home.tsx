import { useEffect, useState } from 'react';
import { FleetTodayCard } from './trips/Booking.js';
import type { CompanySetup, HomeDay, HomeView } from '@pareto/parking/contract';
import { formatChf, Show, spaceLabel, Tabs, UnreadBadge, useI18n, useRoute } from '@pareto/parking-ui';
import { companyConfigOf } from '@pareto/parking';
import { toAnswer } from '../lib/carpool.js';
import { useModules } from '../lib/modules.js';
import { usePanes } from '../lib/layout.js';
import { rideAsks, requestsWaiting } from '../lib/waiting.js';
import { clock as hhmm, dayName, holdingText, type CompareResult, type HoldLine } from '../lib/home.js';
import { fmtClock, fmtDay, fmtDayHead, sayDay, useAct } from '../lib/ui.js';
import { ScreenPathProvider, to, useScreenPath } from '../lib/nav.js';
import { News } from './News.js';
import { Book } from './Book.js';
import { useTripLine } from './DayTrip.js';
import { ReportProblem } from './Report.js';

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
  const { t, lang } = useI18n();
  const [, sub, ...rest] = useScreenPath();
  const res = useRoute('GET /api/me/home', { query: { days: 2 } });
  const company = useRoute('GET /api/company', {});
  const commute = useRoute('GET /api/me/commute', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const [done, setDone] = useState<string | null>(null);
  // What an action did belongs to the day it was done on.
  useEffect(() => setDone(null), [sub]);
  const panes = usePanes();
  const parkingOn = useModules().parking;
  const days = sub === 'days' && parkingOn;
  const dayIx = sub === 'next' && !panes ? 1 : 0;
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : res.state === 'ok' ? (res.data.days[0]?.date ?? '') : '';
  const status = done ? (
    <p role="status" className="pd-card me-ok">
      {done}
    </p>
  ) : null;
  // A computer: no switch between today, tomorrow and other days; the calendar sits beside the day.
  if (panes)
    return (
      <Show res={res}>
        {(h) => (
          <Show res={company}>
            {(co) => (
              <>
                <header className="me-head">
                  <h1>{h.days[0] ? fmtDayHead(h.days[0].date, lang, { weekday: 'long', day: 'numeric', month: 'long' }) : t('m.today')}</h1>
                </header>
                <div className="me-today-grid">
                  <div className="me-pane">
                    {status}
                    <WaitingForYou h={h} />
                    <DeskMessageCard />
                    <TodayBody h={h} co={co} today={today} now={clock.state === 'ok' ? clock.data.now : ''} dayIx={0} pareto={commute.state === 'ok' ? commute.data.pareto : null} onDone={setDone} noHead />
                    {h.days[1] && parkingOn ? (
                      <section className="me-stack" aria-labelledby="next-day">
                        <h2 id="next-day" className="me-h2">
                          {dayName(h.days[1].date, today) === 'tomorrow' ? t('m.tomorrow') : fmtDayHead(h.days[1].date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}
                        </h2>
                        <DayCard day={h.days[1]} co={co} today={today} onDone={setDone} />
                      </section>
                    ) : null}
                  </div>
                  {/* No parking: no calendar to book or release in. */}
                  {parkingOn ? (
                    <section className="pd-card me-stack me-pane" aria-labelledby="other-days" id="other-days">
                      <h2 id="other-days" className="me-h2" style={{ marginTop: 0 }}>
                        {t('m.dk.otherDays')}
                      </h2>
                      <ScreenPathProvider path={['book', ...(days ? rest : [])]}>
                        <Book />
                      </ScreenPathProvider>
                    </section>
                  ) : null}
                </div>
              </>
            )}
          </Show>
        )}
      </Show>
    );
  return (
    <>
      <DayTabs h={res.state === 'ok' ? res.data : null} today={today} on={days ? 'days' : String(dayIx)} />
      {days ? (
        <>
          <header className="me-head">
            <h1>{t('m.act.otherDays')}</h1>
          </header>
          <ScreenPathProvider path={['book', ...rest]}>
            <Book />
          </ScreenPathProvider>
        </>
      ) : (
        <>
          {status}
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
  const parking = useModules().parking;
  const name = (d: string) => (dayName(d, today) === 'today' ? t('m.today') : dayName(d, today) === 'tomorrow' ? t('m.tomorrow') : fmtDay(d, lang));
  const items = [
    { id: '0', label: h?.days[0] ? name(h.days[0].date) : t('m.today'), href: to.today() },
    ...(h?.days[1] ? [{ id: '1', label: name(h.days[1].date), href: to.tomorrow() }] : []),
    // No parking: no calendar to book or release in.
    ...(parking ? [{ id: 'days', label: t('m.act.otherDays'), href: to.days() }] : []),
  ];
  return <Tabs items={items} value={on} label={t('m.home.day')} stretch />;
}

function TodayBody({ h, co, today, now, dayIx, pareto, onDone, noHead }: { h: HomeView; co: CompanySetup; today: string; now: string; dayIx: number; pareto: CompareResult | null; onDone(text: string | null): void; noHead?: boolean }) {
  const { t, lang } = useI18n();
  // 14 Dec: a company without parking (travel only) shows no space, no yearly ask, no car park problem.
  const parking = useModules().parking;
  const shown = h.days[Math.min(dayIx, h.days.length - 1)];
  if (!shown) return <p className="pd-k">{t('m.home.noDays')}</p>;
  // A release of today can be taken back until the leftovers time only; the API may still offer it later.
  const late = shown.date === today && now.slice(11, 16) >= companyConfigOf(co.company).leftoversUntil;
  const day: HomeDay = late ? { ...shown, actions: shown.actions.filter((a) => a !== 'undoRelease') } : shown;
  return (
    <>
      {noHead ? null : (
        <header className="me-head">
          <h1>{fmtDayHead(day.date, lang, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
        </header>
      )}
      {noHead ? null : (
        <>
          <WaitingForYou h={h} />
          <DeskMessageCard />
        </>
      )}
      <Employment e={h.employee.employment} today={today} />
      {dayIx === 0 && !noHead ? <SurveyCard /> : null}
      {dayIx === 0 ? <FirstDaysCard h={h} /> : null}
      {parking ? <DayCard day={day} co={co} today={today} onDone={onDone} /> : null}
      {parking && dayIx === 0 ? <YearlyAskCard h={h} today={today} /> : null}
      {/* B5 (QW1, QW6): on the day itself, a taken space or a full car park, and the help line. */}
      {/* R1 (T-21): not before the first working day (nor after the last). */}
      {parking && day.date === today && (!h.employee.employment?.from || h.employee.employment.from <= today) && (!h.employee.employment?.to || h.employee.employment.to >= today) ? <ReportProblem co={co} siteId={h.employee.siteId} {...('carParkId' in day.holding && day.holding.carParkId ? { carParkId: day.holding.carParkId } : {})} {...('space' in day.holding && typeof day.holding.space === 'string' ? { space: day.holding.space } : {})} /> : null}
      {/* F6: today's and tomorrow's pool vehicle, with the key box code. */}
      {(h.fleetToday ?? []).filter((b) => b.booking.from.slice(0, 10) === day.date).map((b) => (
        <FleetTodayCard key={b.booking.id} b={b} />
      ))}
      <TripLine h={h} day={day} pareto={pareto} />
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
  const cpName = (id: string) => co.carParks.find((c) => c.id === id)?.name ?? id;
  const x = holdingText(day, today, st, cp, cpName);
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
      {/* R4 (E-07): the person's visitors that day, with the arrival time. */}
      {(day.visitors ?? []).map((v, i) => (
        <span key={`v${i}`} data-testid="day-visitor">
          {v.arrivedAt ? t('m.r4.visitorArrived', { name: v.name, carPark: cpName(v.carParkId), time: fmtClock(v.arrivedAt) }) : v.arrival ? t('m.r4.visitorAt', { name: v.name, carPark: cpName(v.carParkId), time: v.arrival }) : t('m.r4.visitorNoTime', { name: v.name, carPark: cpName(v.carParkId) })}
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

/**
 * "Waiting for you" (10 Dec desktop review): every action that waits on me, one row each with
 * its button to the place where it is done. The same things make the badges (lib/waiting.ts).
 */
function WaitingForYou({ h }: { h: HomeView }) {
  const { t, l, lang } = useI18n();
  const mods = useModules();
  const inv = useRoute('GET /api/me/carpool-invitations', {});
  const crew = useRoute('GET /api/me/carpool/crew', {});
  const req = useRoute('GET /api/me/requests', {});
  const invites = mods.carpool && inv.state === 'ok' ? toAnswer(inv.data) : [];
  const asks = mods.carpool && crew.state === 'ok' ? rideAsks(crew.data) : [];
  const reqs = req.state === 'ok' ? requestsWaiting(req.data) : [];
  const claims = mods.travelExpense ? (h.tripsToClaim ?? 0) : 0;
  // AG3: the desk asked to check the address on the map.
  const askRes = useRoute('GET /api/me/address/ask', {});
  const addrAsk = askRes.state === 'ok' ? askRes.data : null;
  const n = invites.length + asks.length + reqs.length + (claims ? 1 : 0) + (addrAsk ? 1 : 0);
  if (!n) return null;
  const Row = ({ kind, text, sub, go, button, testId }: { kind: 'carpool' | 'request' | 'claim' | 'address'; text: string; sub?: string; go: string; button: string; testId?: string }) => (
    <div className="me-wait-row" data-testid={testId}>
      <span className="me-wait-kind">{t(`m.dk.kind.${kind}`)}</span>
      <span className="me-wait-text">
        <b>{text}</b>
        {sub ? <span className="pd-k">{sub}</span> : null}
      </span>
      <a className="pd-btn" href={go}>
        {button}
      </a>
    </div>
  );
  return (
    <section className="pd-card me-wait" aria-labelledby="waiting-title">
      <div className="me-wait-head">
        <b id="waiting-title">{t('m.dk.waitTitle')}</b>
        <UnreadBadge n={invites.length + asks.length + reqs.length + claims + (addrAsk ? 1 : 0)} label={t('m.dk.waitingN', { n: invites.length + asks.length + reqs.length + claims + (addrAsk ? 1 : 0) })} />
      </div>
      {invites.map((i) => (
        <Row key={i.requestId} kind="carpool" text={t('m.dk.invite', { name: i.from.name })} sub={[l(i.offer.name), i.period ? `${fmtDay(i.period.from, lang)} – ${fmtDay(i.period.to, lang)}` : null].filter(Boolean).join(' · ')} go={to.carpool()} button={t('m.dk.answer')} testId="home-invite" />
      ))}
      {asks.map((p) => (
        <Row key={p.displayName} kind="carpool" text={t('m.dk.ask', { name: p.displayName })} sub={t('m.dk.askSub')} go={to.carpool()} button={t('m.dk.answer')} testId="home-ride-ask" />
      ))}
      {reqs.map((r) => (
        <Row key={r.request.id} kind="request" text={r.waitingOn === 'employee' ? t('m.dk.reqAnswer', { offer: l(r.offer.name) }) : t('m.dk.reqUnread', { offer: l(r.offer.name), n: r.unread ?? 0 })} go={to.requests(r.request.id)} button={t('m.dk.open')} testId="home-desk" />
      ))}
      {addrAsk ? <Row kind="address" text={t('m.dk.addressAsk')} sub={t('m.dk.addressSub', { date: fmtDay(addrAsk.dueOn, lang) })} go={to.address()} button={t('m.dk.check')} testId="home-address-ask" /> : null}
      {claims ? <Row kind="claim" text={t('m.dk.claims', { n: claims })} go={to.claims()} button={t('m.dk.claim')} testId="home-claims" /> : null}
    </section>
  );
}

/** The desk's latest message outside any request, while unread: on Today, so it is never hidden behind Me. */
function DeskMessageCard() {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/me/desk-thread', {});
  if (res.state !== 'ok' || !res.data.unread) return null;
  const last = [...res.data.messages].reverse().find((m) => m.from === 'desk');
  if (!last) return null;
  const when = `${fmtDay(last.at.slice(0, 10), lang)} ${last.at.slice(11, 16)}`;
  return (
    <section className="pd-card me-deskmsg" aria-labelledby="deskmsg-title" data-testid="home-desk-message">
      <div className="me-opt-head">
        <span className="me-row">
          <b id="deskmsg-title">{t('m.dk.deskTitle')}</b>
          <UnreadBadge n={res.data.unread} />
        </span>
        <a href={to.messages()}>{t('m.dk.allMessages')} ›</a>
      </div>
      <span className="pd-k">{t('m.dk.deskFrom', { when })}</span>
      <blockquote>{last.body.length > 280 ? `${last.body.slice(0, 280)}…` : last.body}</blockquote>
      <div className="me-row">
        <a className="pd-btn" href={to.messages()}>
          {t('m.dk.reply')}
        </a>
      </div>
    </section>
  );
}

/** B1 (QW4): the open yearly request: when its round runs and its results come, or the waitlist place. */
function YearlyAskCard({ h, today }: { h: HomeView; today: string }) {
  const { t, l, lang } = useI18n();
  const a = h.yearlyAsk;
  if (!a) return null;
  // R4 (T-04): a round whose day is past reads in the past tense.
  const ran = !!a.round && a.round.runsAt.slice(0, 10) < today;
  const line =
    a.state === 'round' && a.round && ran
      ? a.round.resultsOn === a.round.runsAt.slice(0, 10)
        ? t('m.r4.ranRoundSameDay', { d0: sayDay(a.round.runsAt, lang) })
        : t('m.r4.ranRound', { d0: sayDay(a.round.runsAt, lang), d1: sayDay(a.round.resultsOn, lang) })
      : a.state === 'round' && a.round
      ? a.round.resultsOn === a.round.runsAt.slice(0, 10)
        ? t('m.b1.ask.roundSameDay', { d0: sayDay(a.round.runsAt, lang) })
        : t('m.b1.ask.round', { d0: sayDay(a.round.runsAt, lang), d1: sayDay(a.round.resultsOn, lang) })
      : a.state === 'resultsLate'
        ? t('m.r6.resultsLate')
      : a.state === 'notDecided'
        ? a.carried
          ? t('m.r6.notDecidedKept', { year: a.year ?? '', carPark: a.carried.carParkName })
          : t('m.r6.notDecided', { year: a.year ?? '' })
      : a.state === 'proofWait'
        ? t('m.r6.proofWait')
      : a.state === 'late' && a.round
        ? t('m.b1.ask.late', { d0: sayDay(a.round.resultsOn, lang) })
        : a.state === 'waitlisted'
          ? a.position
            ? t('m.b1.ask.waitlisted', { n: a.position })
            : t('m.b1.ask.waitlistedNoRank')
          : t('m.b1.ask.noRound');
  return (
    <section className="pd-card me-stack" aria-labelledby="yearly-ask" data-testid="yearly-ask">
      <b id="yearly-ask">{t('m.b1.ask.title', { offer: l(a.offer.name) })}</b>
      <span>{line}</span>
      <a href={to.requests(a.requestId)}>{t('m.b1.ask.open')}</a>
    </section>
  );
}

/** B1 (QW4): a new joiner without a space: where to park on the first days. */
function FirstDaysCard({ h }: { h: HomeView }) {
  const { t, l, lang } = useI18n();
  const f = h.firstDays;
  if (!f) return null;
  const o = f.dayOffer;
  const book = o ? (o.priceChf ? t(o.firstCome ? 'm.b1.first.bookFirstCome' : 'm.b1.first.bookRound', { offer: l(o.name), chf: formatChf(o.priceChf, lang) }) : t('m.b1.first.bookFree', { offer: l(o.name) })) : null;
  return (
    <section className="pd-card me-stack" aria-labelledby="first-days" data-testid="first-days">
      <b id="first-days">{t('m.b1.first.title')}</b>
      <span>{t('m.b1.first.from', { d0: sayDay(f.from, lang) })}</span>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {book ? <li>{book}</li> : null}
        <li>{t('m.b1.first.pt')}</li>
        {f.yearlyRequestId ? <li>{t('m.b1.first.yearly')}</li> : null}
      </ul>
      {o ? (
        <a className="pd-btn" href={to.days('book', f.from)}>
          {t('m.b1.first.book')}
        </a>
      ) : null}
    </section>
  );
}

/**
 * SV2, SV3: the commute survey while it is open and not answered, else the week check when a change
 * asks for it (a joiner 4 weeks in, a move, a benefit, work days). Nothing when the module is off.
 */
function SurveyCard() {
  const { t, lang } = useI18n();
  const on = useModules().survey;
  const sv = useRoute('GET /api/me/survey', {});
  const wc = useRoute('GET /api/me/week-check', {});
  if (!on) return null;
  const s = sv.state === 'ok' ? sv.data : null;
  if (s && s.state === 'open' && !s.answer)
    return (
      <section className="pd-card me-stack" data-testid="survey-card">
        <b>{t('m.sv.card', { year: s.year, date: fmtDay(s.open.to, lang, { day: 'numeric', month: 'long' }) })}</b>
        <a className="pd-btn pri" href={to.survey()}>
          {t('m.sv.cardGo')}
        </a>
      </section>
    );
  const w = wc.state === 'ok' ? wc.data : null;
  if (w?.due)
    return (
      <section className="pd-card me-stack" data-testid="week-check-card">
        <b>{t('m.sv.wcCard')}</b>
        <span className="pd-k">{t(`m.sv.wcWhy.${w.due.reason}`)}</span>
        <a className="pd-btn pri" href={to.week()}>
          {t('m.sv.wcGo')}
        </a>
      </section>
    );
  return null;
}

/** T13: a joiner sees their first day, a leaver their last day (the week check asks them 4 weeks in). */
function Employment({ e, today }: { e: HomeView['employee']['employment']; today: string }) {
  const { t, lang } = useI18n();
  // Modules (14 Dec): no permit and no waitlist without parking.
  const parkingOn = useModules().parking;
  if (e?.to && e.to >= today) return <section className="pd-card" role="status">{t('m.emp.leavesOn', { day: fmtDay(e.to, lang, { weekday: 'long', day: 'numeric', month: 'long' }) })}</section>;
  if (e?.from && e.from > today)
    return (
      <section className="pd-card me-stack" role="status">
        <span>{t(parkingOn ? 'm.emp.startsOn' : 'm.mo.emp.startsOn', { day: fmtDay(e.from, lang, { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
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
  // R4 (T-05): a release paired with a day at another site: that day is what can be cancelled.
  const away = h.kind === 'released' ? h.away : undefined;
  const cpName = (id: string) => co.carParks.find((c) => c.id === id)?.name ?? id;
  const awayNames = away ? { away: cpName(away.carParkId), home: cpName(away.homeCarParkId), day: when } : null;
  const cancellable = h.kind === 'booking' || h.kind === 'requested' || h.kind === 'waitlisted' || !!away;
  const target = away ?? h;
  const cancel = () =>
    void run(
      (c) =>
        'bookingId' in target && target.bookingId
          ? c.call('DELETE /api/me/bookings/:id', { params: { id: target.bookingId } })
          : c.call('POST /api/me/requests/:id/cancel', { params: { id: (target as { requestId: string }).requestId } }),
      () => {
        setConfirming(false);
        onDone(awayNames ? t('m.r4.away.cancelled', awayNames) : t(h.kind === 'booking' ? 'm.done.cancelBooking' : 'm.done.cancelAsk', { day: when }));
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
            <span>{awayNames ? t('m.r4.away.confirm', awayNames) : t(h.kind === 'booking' ? 'm.act.confirmCancelBooking' : 'm.act.confirmCancelAsk', { day: when })}</span>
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
            {awayNames ? t('m.r4.away.cancel', awayNames) : t(h.kind === 'booking' ? 'm.act.cancelBooking' : 'm.act.cancelAsk')}
          </button>
        )
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}
