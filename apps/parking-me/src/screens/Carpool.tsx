import { useState, type ReactNode } from 'react';
import type { CarpoolInvitation, CarpoolMatch, MyCrew, MyOffer } from '@pareto/parking/contract';
import type { ParkingRequest } from '@pareto/parking/types';
import { formatChf, useI18n, useRoute } from '@pareto/parking-ui';
import { to } from '../lib/nav.js';
import { usePanes } from '../lib/layout.js';
import { CarpoolProfileCard } from './CarpoolProfile.js';
import { crewRows, invitationState, isPending, matchAction, remindAgainAt, remindedNow, remindState, sortMatches, toAnswer } from '../lib/carpool.js';
import { canPickStart, periodFrom } from '../lib/offers.js';
import { fmtDay, sayDay, useAct } from '../lib/ui.js';
import { DateField } from '@pareto/parking-ui';
import { addDays, nextWorkingDay } from '@pareto/parking/dates';

/**
 * R1 (K-02, K-04): before riding, the person picks the first day (tomorrow at the earliest, the next
 * working day by default) and reads what ends the day before. `ends` names what stops.
 */
function StartChoice({ label, from, setFrom, min, ends }: { label: string; from: string; setFrom(v: string): void; min: string; ends: { key: string; name: string; onLeave?: boolean }[] }) {
  const { t, lang } = useI18n();
  const before = from ? fmtDay(addDays(from, -1), lang, LONG) : '';
  const first = from ? fmtDay(from, lang, LONG) : '';
  return (
    <div className="me-stack" data-testid="start-choice">
      <label className="me-stack" style={{ gap: 4 }}>
        <span className="pd-k">{label}</span>
        <DateField className="pd-input" value={from} min={min} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <ul className="me-ul">{ends.length ? ends.map((x) => <li key={x.key}>{x.onLeave ? t('m.cp.onLeave', { offer: x.name, date: first }) : t('m.cp.givesUp', { offer: x.name, date: before })}</li>) : <li>{t('m.r1.keepsNothing')}</li>}</ul>
    </div>
  );
}

/** My permits that would pause (M2: on leave while riding) or end if I rode from `from`. */
function useOwnPermits(from: string): { key: string; name: string; onLeave?: boolean }[] {
  const { l } = useI18n();
  const grants = useRoute('GET /api/me/grants', {});
  const offers = useRoute('GET /api/me/offers', {});
  if (grants.state !== 'ok' || !from) return [];
  const name = (id: string) => (offers.state === 'ok' ? offers.data.find((o) => o.offer.id === id)?.offer.name : undefined);
  return grants.data
    .filter((g) => (g.kind === 'permit' || (g.kind === 'carpoolPermit' && g.crewRole !== 'passenger')) && !(g.endedOn && g.endedOn < g.from) && (g.endedOn ?? g.to) >= from)
    .map((g) => ({ key: g.id, name: (name(g.offerId) && l(name(g.offerId)!)) || g.offerId, ...(g.kind === 'permit' ? { onLeave: true } : {}) }));
}

const LONG = { day: 'numeric', month: 'short', year: 'numeric' } as const;

/**
 * Carpool invitations where I am a partner (T3). On Home only those waiting for my answer
 * (`pendingOnly`); on Requests all of them, with what happened after.
 */
export function CarpoolInvitations({ pendingOnly = false }: { pendingOnly?: boolean }) {
  const res = useRoute('GET /api/me/carpool-invitations', {});
  const company = useRoute('GET /api/company', {});
  if (res.state !== 'ok') return null;
  const shown = pendingOnly ? toAnswer(res.data) : res.data;
  if (!shown.length) return null;
  const carParkName = (id?: string) => (id && company.state === 'ok' ? company.data.carParks.find((c) => c.id === id)?.name : undefined) ?? id ?? '';
  return (
    <>
      {shown.map((inv) => (
        <InvitationCard key={inv.requestId} inv={inv} carPark={carParkName(inv.carParkId)} />
      ))}
    </>
  );
}

function InvitationCard({ inv, carPark }: { inv: CarpoolInvitation; carPark: string }) {
  const { t, l, lang } = useI18n();
  const { busy, error, run } = useAct();
  const state = invitationState(inv);
  // Occasional days a passenger keeps: the occasional offer's quota rule for carpool passengers (Cyprien 10 Dec).
  const offers = useRoute('GET /api/me/offers', {});
  const occ = offers.state === 'ok' ? offers.data.find((o) => o.offer.type === 'occasional')?.offer : undefined;
  const passengerDays = occ?.quota?.byCondition?.find((x) => 'field' in x.when && x.when.field === 'isCarpoolPassenger' && x.when.op === 'isTrue')?.perMonth;
  const from = inv.period ? fmtDay(inv.period.from, lang, LONG) : '';
  const to = inv.period ? fmtDay(inv.period.to, lang, LONG) : '';
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  // R1 (K-02): the first day riding, from tomorrow (or the carpool's start); the own permit ends the day before.
  const earliest = today ? (inv.period && inv.period.from > addDays(today, 1) ? inv.period.from : addDays(today, 1)) : '';
  const [start, setStart] = useState('');
  const from1 = start || (earliest && today ? (inv.period && inv.period.from > today ? earliest : nextWorkingDay(today) > earliest ? nextWorkingDay(today) : earliest) : '');
  const answer = (route: 'POST /api/me/requests/:id/confirm-carpool' | 'POST /api/me/requests/:id/decline-carpool') =>
    void run((c) => (route === 'POST /api/me/requests/:id/confirm-carpool' ? c.call(route, { params: { id: inv.requestId }, body: from1 ? { from: from1 } : {} }) : c.call(route, { params: { id: inv.requestId } })));
  return (
    <section className="pd-card me-stack" style={state === 'pending' ? { borderColor: 'var(--accent)' } : undefined} aria-label={t('m.cp.inviteTitle')}>
      <div className="me-opt-head">
        <b>{t('m.cp.inviteTitle')}</b>
        <span className="pd-pill" style={{ background: state === "pending" || state === "granted" ? "var(--accent-tint)" : "var(--bg-alt)", color: state === "pending" || state === "granted" ? "var(--accent)" : "var(--text-muted)" }}>{t(`m.cp.state.${state}`)}</span>
      </div>
      <span>{from ? t('m.cp.invite', { name: inv.from.name, from }) : t('m.cp.inviteNoDate', { name: inv.from.name })}</span>
      <span className="pd-k">{[l(inv.offer.name), carPark, from && to ? t('m.req.period', { from, to }) : ''].filter(Boolean).join(' · ')}</span>
      {state === 'pending' || state === 'waitingOthers' || state === 'granted' ? (
        <ul className="me-ul">
          {/* K2: the driver holds the permit; a passenger pays nothing and gets more occasional days and rides home. */}
          <li>{t('m.cp.oneSpace')}</li>
          <li>{t('m.crew.perk.free')}</li>
          {passengerDays !== undefined ? <li>{t('m.crew.perk.days', { n: passengerDays })}</li> : null}
          {state === 'granted' || state === 'pending' ? null : inv.givesUp.length ? (
            inv.givesUp.map((g) => <li key={g.grantId}>{g.onLeave ? t('m.cp.onLeave', { offer: l(g.offerName), date: fmtDay(addDays(g.endsOn, 1), lang, LONG) }) : t('m.cp.givesUp', { offer: l(g.offerName), date: fmtDay(g.endsOn, lang, LONG) })}</li>)
          ) : (
            <li>{t('m.cp.givesUpNothing')}</li>
          )}
        </ul>
      ) : null}
      {state === 'pending' && earliest ? <StartChoice label={t('m.r1.firstDay')} from={from1} setFrom={setStart} min={earliest} ends={inv.givesUp.map((g) => ({ key: g.grantId, name: l(g.offerName), ...(g.onLeave ? { onLeave: true } : {}) }))} /> : null}
      <span className="pd-k">{t(`m.cp.after.${state}`)}</span>
      {state === 'pending' ? (
        <div className="me-row">
          <button className="pd-btn pri" disabled={busy} onClick={() => answer('POST /api/me/requests/:id/confirm-carpool')}>
            {t('m.cp.confirm')}
          </button>
          <button className="pd-btn" disabled={busy} onClick={() => answer('POST /api/me/requests/:id/decline-carpool')}>
            {t('m.cp.decline')}
          </button>
        </div>
      ) : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}

/** The crew on the driver's carpool request card: each passenger's answer, a reminder, and the way to the crew screen. */
export function CarpoolCrew({ r }: { r: ParkingRequest }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/me/carpool/crew', {});
  const crew = res.state === 'ok' && res.data?.crew.permitRequestId && res.data.crew.permitRequestId === r.id ? res.data : null;
  const rows = crewRows(crew);
  const remind = remindState(r, crew);
  const manage = (
    <a className="pd-btn" href={to.carpool()}>
      {t('m.crew.manage')}
    </a>
  );
  return (
    <div className="me-stack">
      {rows.length ? (
        <ul className="me-ul">
          {rows.map((p) => (
            <li key={p.name}>
              {t(`m.cp.partner.${p.state}`, { name: p.name })}
              {p.state === 'waiting' ? <InvitedWhen invitedAt={p.invitedAt} remindedAt={p.remindedAt} lang={lang} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <span className="pd-k">{t('m.crew.noneYet')}</span>
      )}
      {remind.can && crew ? <RemindCrew requestId={r.id} crew={crew}>{manage}</RemindCrew> : <div className="me-row">{manage}</div>}
    </div>
  );
}

/** Usage sim (run 3): when the invitation went out and when it was last reminded, after the passenger's line. */
function InvitedWhen({ invitedAt, remindedAt, lang }: { invitedAt?: string | undefined; remindedAt?: string | undefined; lang: Parameters<typeof sayDay>[1] }) {
  const { t } = useI18n();
  if (!invitedAt) return null;
  return (
    <span className="pd-k" data-testid="invited-when">
      {' · '}
      {t('m.us.invitedOn', { day: sayDay(invitedAt, lang) })}
      {remindedAt ? ` · ${t('m.us.remindedOn', { day: sayDay(remindedAt, lang), time: remindedAt.slice(11, 16) })}` : ''}
    </span>
  );
}

/**
 * Usage sim (run 3, Sofia): Remind says who it reached and when; reminded in the last day, it waits
 * and says from when it works again (the API refuses sooner).
 */
function RemindCrew({ requestId, crew, children }: { requestId: string; crew: MyCrew; children?: ReactNode }) {
  const { t, lang } = useI18n();
  const clock = useRoute('GET /api/demo/clock', {});
  const now = clock.state === 'ok' ? clock.data.now : '';
  const { busy, error, run } = useAct();
  const [sent, setSent] = useState<{ names: string[]; at: string } | null>(null);
  const again = remindAgainAt(crew, now);
  const remind = () => {
    const names = remindedNow(crew, now);
    void run((c) => c.call('POST /api/me/requests/:id/remind-carpool', { params: { id: requestId } }), () => setSent({ names, at: now }));
  };
  return (
    <div className="me-stack">
      <div className="me-row">
        <button className="pd-btn" disabled={busy || !now || !!again} onClick={remind} data-testid="remind">
          {t('m.cp.remind')}
        </button>
        {children}
      </div>
      {sent ? (
        <span role="status" data-testid="remind-sent">
          {t('m.us.remindSent', { names: sent.names.join(', '), day: sayDay(sent.at, lang), time: sent.at.slice(11, 16) })}
        </span>
      ) : again ? (
        <span className="pd-k">{t('m.us.remindAgain', { day: sayDay(again, lang), time: again.slice(11, 16) })}</span>
      ) : (
        <span className="pd-k">{t('m.cp.remindHelp')}</span>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </div>
  );
}

const FIT_COLOR = { good: 'var(--accent)', ok: 'var(--text-muted)' } as const;

/**
 * K3, #carpool: my crew (driver or passenger), then colleagues who fit my route and times. Names
 * are first name and initial until both sides accepted; never an address.
 */
export function CarpoolScreen() {
  const { t } = useI18n();
  const profile = useRoute('GET /api/me/carpool/profile', {});
  const crew = useRoute('GET /api/me/carpool/crew', {});
  const matches = useRoute('GET /api/me/carpool/matches', {});
  const offers = useRoute('GET /api/me/offers', {});
  const commute = useRoute('GET /api/me/commute', {});
  const company = useRoute('GET /api/company', {});
  const panes = usePanes();
  if (profile.state !== 'ok' || crew.state !== 'ok') return <p className="pd-k">{t('c.loading')}</p>;
  const p = profile.data;
  const c = crew.data;
  const carpoolOffer = offers.state === 'ok' ? offers.data.find((m) => m.offer.type === 'carpool') : undefined;
  const me = commute.state === 'ok' ? commute.data.employee : null;
  const site = me && company.state === 'ok' ? company.data.sites.find((x) => x.id === me.siteId) : undefined;
  const window = (commute.state === 'ok' ? commute.data.record?.arrivalWindow : undefined) ?? site?.arrivalWindow;
  // The opt-in and its days and times: first when I am not in yet, last once I am.
  const profileCard = me ? <CarpoolProfileCard arrive={window} firstName={me.firstName ?? ''} lastName={me.lastName ?? ''} town={me.home.town} /> : null;
  const mine = (
    <>
      {/* B4 (Y2): only invitations to answer; a crew I ride in or left is told by its crew card. */}
      <CarpoolInvitations pendingOnly />
      {c ? <CrewCard crew={c} offer={carpoolOffer} /> : null}
      {!p?.optedIn ? (
        profileCard
      ) : (!c || isPending(c)) && p.role !== 'passenger' && carpoolOffer && !(c && c.passengers.length) ? (
        <section className="pd-card me-stack">
          <b>{t('m.crew.drive')}</b>
          <span className="pd-k">{t('m.crew.driveHelp')}</span>
          {carpoolOffer.status === 'eligible' ? (
            <a className="pd-btn pri" href={to.offer(carpoolOffer.offer.id)}>
              {t('m.crew.askPermit')}
            </a>
          ) : (
            <span className="pd-k">{t(`m.crew.permit.${carpoolOffer.status}`)}</span>
          )}
        </section>
      ) : null}
    </>
  );
  const others = p?.optedIn ? (
        <section className="me-stack" aria-labelledby="matches-title">
          <h2 id="matches-title" className="me-h2">
            {t('m.cpm.title')}
          </h2>
          {matches.state === 'ok' ? (
            matches.data.length ? (
              <div role="list" className="me-list">
                {sortMatches(matches.data).map((m) => (
                  <MatchCard key={m.matchId} m={m} crew={c} />
                ))}
              </div>
            ) : (
              <p className="pd-k">{t('m.cpm.none')}</p>
            )
          ) : null}
          {c?.me === 'driver' && !isPending(c) && c.seatsLeft > 0 ? <InviteByEmail /> : null}
        </section>
      ) : null;
  // A computer: my invitations, crew and profile on the left, colleagues on my way on the right.
  if (panes && p?.optedIn)
    return (
      <div className="me-panes flip">
        <div className="me-pane">
          {mine}
          {profileCard}
        </div>
        <div className="me-pane">{others}</div>
      </div>
    );
  return (
    <>
      {mine}
      {others}
      {p?.optedIn ? profileCard : null}
    </>
  );
}

function MatchCard({ m, crew }: { m: CarpoolMatch; crew: MyCrew | null }) {
  const { t } = useI18n();
  const { busy, error, run } = useAct();
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  // R1 (K-04): "Ask to ride" first shows the first day and what ends the day before.
  const [asking, setAsking] = useState(false);
  const [start, setStart] = useState('');
  const from = start || (today ? nextWorkingDay(today) : '');
  const ends = useOwnPermits(asking ? from : '');
  const action = matchAction(m, crew);
  const days = m.daysInCommon.map((d) => t(`m.cpp.day.${d}`)).join(' ');
  return (
    <section role="listitem" className="pd-card me-stack" aria-label={m.displayName}>
      <div className="me-opt-head">
        <span className="me-opt-name">
          <b>{m.displayName}</b> <span className="pd-k">· {m.area}</span>
        </span>
        <span className="pd-pill" style={{ background: 'var(--bg-alt)', color: FIT_COLOR[m.fit] }}>
          {t(`m.cpm.fit.${m.fit}`)}
        </span>
      </div>
      <span className="pd-k">
        {[t(m.role === 'passenger' ? 'm.cpm.lineRides' : 'm.cpm.lineDrives'), m.detourMin > 0 ? t('m.cpm.lineDetour', { n: m.detourMin }) : t('m.b4.onTheWay'), m.arriveGapMin || m.departGapMin ? t('m.cpm.lineGap', { a: m.arriveGapMin, d: m.departGapMin }) : null, days].filter(Boolean).join(' · ')}
      </span>
      {action === 'invite' ? (
        <button className="pd-btn pri" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/carpool/crew/invite', { body: { matchId: m.matchId } }))}>
          {t('m.cpm.invite')}
        </button>
      ) : action === 'askRide' ? (
        asking && today ? (
          <div className="me-stack">
            <StartChoice label={t('m.r1.firstDay')} from={from} setFrom={setStart} min={addDays(today, 1)} ends={ends} />
            <div className="me-row">
              <button className="pd-btn pri" disabled={busy || !from} onClick={() => void run((c) => c.call('POST /api/me/carpool/ask', { body: { matchId: m.matchId, from } }), () => setAsking(false))} data-testid="ask-ride-send">
                {t('m.r1.sendAsk')}
              </button>
              <button className="pd-btn" disabled={busy} onClick={() => setAsking(false)}>
                {t('m.r1.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button className="pd-btn pri" disabled={busy} onClick={() => setAsking(true)} data-testid="ask-ride">
            {t('m.dk.askRide')}
          </button>
        )
      ) : action === 'asked' ? (
        <div className="me-row">
          <span className="pd-k">{t('m.dk.askedSent', { name: m.displayName })}</span>
          <button className="pd-btn pd-btn-s" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/carpool/ask/withdraw', { body: { matchId: m.matchId } }))} data-testid="withdraw-ask">
            {t('m.b4.withdrawAsk')}
          </button>
        </div>
      ) : action === 'asksYou' ? (
        <span className="pd-k">{t('m.b4.asksYou')}</span>
      ) : (
        <span className="pd-k">{t(`m.cpm.act.${action}`)}</span>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}

function InviteByEmail() {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAct();
  return (
    <form
      className="pd-card me-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!email.trim()) return;
        void run((c) => c.call('POST /api/me/carpool/crew/invite', { body: { email: email.trim() } }), () => (setEmail(''), setSent(true)));
      }}
    >
      <label>
        <span>{t('m.cpm.email')}</span>
        <input type="email" value={email} autoComplete="off" placeholder="prenom.nom@…" onChange={(e) => (setEmail(e.target.value), setSent(false))} />
        <small className="pd-k">{t('m.cpm.emailHelp')}</small>
      </label>
      <button className="pd-btn" type="submit" disabled={busy || !email.trim()}>
        {t('m.cpm.invite')}
      </button>
      {sent ? <span className="pd-k" role="status">{t('m.cpm.emailSent')}</span> : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </form>
  );
}

/** The crew I drive or ride in: who, what it costs or gives, and leaving or removing. */
function CrewCard({ crew, offer }: { crew: MyCrew; offer?: MyOffer }) {
  const { t, l, lang } = useI18n();
  const { busy, error, run } = useAct();
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const tomorrow = today ? addDays(today, 1) : '';
  const [sure, setSure] = useState<string | null>(null);
  const [lastDay, setLastDay] = useState('');
  const [offDay, setOffDay] = useState('');
  const driver = crew.me === 'driver';
  const pending = isPending(crew);
  const st = crew.crew.status;
  const remove = (name: string) => void run((c) => c.call('POST /api/me/carpool/crew/leave', { body: { passengerDisplayName: name } }), () => setSure(null));
  const leave = () => void run((c) => c.call('POST /api/me/carpool/crew/leave', { body: lastDay && lastDay !== today ? { lastDay } : {} }), () => setSure(null));
  const answerAsk = (name: string, answer: 'accepted' | 'declined') => void run((c) => c.call('POST /api/me/carpool/crew/answer', { body: { passengerDisplayName: name, answer } }));
  // R1 (K-04): the driver picks the permit's first day; their own permit ends the day before.
  const [permitStart, setPermitStart] = useState('');
  const permitMin = offer?.earliestStart ?? (today ? addDays(today, 1) : '');
  const permitFrom = permitStart || (today ? (offer?.earliestStart && offer.earliestStart > nextWorkingDay(today) ? offer.earliestStart : nextWorkingDay(today)) : '');
  // B4 (Q1): one tap takes the colleague along and asks for the carpool permit with them aboard.
  const permitBody = () => {
    const o = offer!.offer;
    return {
      offerId: o.id,
      ...(o.carParkIds.length ? { carParkId: o.carParkIds[0]! } : {}),
      // M2: to the end of the start's year; renewed each year while the crew rides.
      ...(permitFrom ? { period: periodFrom(permitFrom, true) } : canPickStart(o) && offer!.earliestStart ? { period: periodFrom(offer!.earliestStart, true) } : {}),
      ...(crew.crew.plate ? { plate: crew.crew.plate, declared: { plates: [crew.crew.plate] } } : { declared: {} }),
      ...(offer!.givesUp.length ? { acknowledgedGivesUp: true } : {}),
    };
  };
  const askPermit = (name?: string) =>
    void run(async (c) => {
      if (name) await c.call('POST /api/me/carpool/crew/answer', { body: { passengerDisplayName: name, answer: 'accepted' } });
      await c.call('POST /api/me/requests', { body: permitBody() });
    });
  const canAsk = !!offer && offer.status === 'eligible';
  // B4 (QW7): a day the driver does not drive releases the crew's space that day; passengers are told.
  const notDriving = (d: string) => void run((c) => c.call('POST /api/me/releases', { body: { dates: [d] } }), () => setOffDay(''));
  const rows = crew.passengers.filter((p) => !p.isMe || driver);
  // M2: a driver who holds or asked for a yearly permit reads what a passenger's yes does to it.
  const myGrants = useRoute('GET /api/me/grants', {});
  const myRequests = useRoute('GET /api/me/requests', {});
  const offers = useRoute('GET /api/me/offers', {});
  const yearly = (id: string) => offers.state === 'ok' && offers.data.some((o) => o.offer.id === id && o.offer.type === 'yearlyPermit');
  const hasYearly =
    driver &&
    !crew.crew.grantId &&
    ((myGrants.state === 'ok' && myGrants.data.some((g) => g.kind === 'permit' && yearly(g.offerId) && !(g.endedOn && g.endedOn < g.from) && (!today || (g.endedOn ?? g.to) >= today))) ||
      (myRequests.state === 'ok' && myRequests.data.some((r) => yearly(r.request.offerId) && ['draft', 'submitted', 'needsCheck', 'waitlisted'].includes(r.request.status))));
  const daysOff = crew.daysOff ?? [];
  return (
    <section className="pd-card me-stack" aria-labelledby="crew-title" style={{ borderColor: 'var(--accent-tint-strong)' }}>
      <div className="me-opt-head">
        <b id="crew-title">{pending ? t('m.b4.pendingTitle') : t(driver ? 'm.crew.mine' : 'm.crew.ride', { name: crew.driver.name })}</b>
        {pending ? null : (
          <span className="pd-pill" style={{ background: st === 'active' ? 'var(--accent-tint)' : 'var(--bg-alt)', color: st === 'active' ? 'var(--accent)' : st === 'grace' || st === 'standardPrice' ? 'var(--signal)' : 'var(--text-muted)' }}>
            {t(`m.crew.st.${st}`)}
          </span>
        )}
      </div>
      <span className="pd-k">
        {pending
          ? t('m.b4.pendingSay')
          : !driver && crew.leavesOn
            ? t('m.r1.rideUntil', { name: crew.driver.name, date: sayDay(crew.leavesOn, lang) })
            : !driver && crew.startsOn
              ? t('m.r1.rideFrom', { name: crew.driver.name, date: sayDay(crew.startsOn, lang) })
              : t(`m.crew.say.${driver ? 'driver' : 'passenger'}.${st}`, { d0: crew.crew.graceUntil ? sayDay(crew.crew.graceUntil, lang) : '' })}
      </span>
      {pending ? (
        <>
          {crew.driverPriceChf !== undefined ? <span className="pd-k">{t('m.crew.price', { chf: formatChf(crew.driverPriceChf, lang) })}</span> : null}
          {hasYearly ? <span className="pd-k" data-testid="crew-yearly-ends">{t('m.crew.yearlyEnds')}</span> : null}
          {canAsk && today ? <StartChoice label={t('m.r1.permitFrom')} from={permitFrom} setFrom={setPermitStart} min={permitMin} ends={offer!.givesUp.map((g) => ({ key: g.offerId, name: g.offerName ? l(g.offerName) : l(g.sentence) }))} /> : null}
          {!canAsk ? <span className="pd-k">{t('m.b4.notEligible')}</span> : null}
        </>
      ) : driver ? (
        <ul className="me-ul">
          {crew.crew.plate ? <li>{t('m.crew.plate', { plate: crew.crew.plate })}</li> : null}
          {crew.driverPriceChf !== undefined ? <li>{t('m.crew.price', { chf: formatChf(crew.driverPriceChf, lang) })}</li> : null}
          {st === 'active' || st === 'forming' ? <li>{t('m.crew.renews')}</li> : null}
          {hasYearly ? <li data-testid="crew-yearly-ends">{t('m.crew.yearlyEnds')}</li> : null}
          <li>{t('m.crew.seatsLeft', { n: crew.seatsLeft, seats: crew.crew.seats })}</li>
        </ul>
      ) : crew.passengerPerks ? (
        <ul className="me-ul" aria-label={t('m.crew.perks')}>
          <li>{t('m.crew.perk.free')}</li>
          <li>{t('m.crew.perk.days', { n: crew.passengerPerks.occasionalDaysPerMonth })}</li>
        </ul>
      ) : null}
      {rows.length ? (
        <>
          <b style={{ fontSize: 13 }}>{t(driver ? 'm.crew.passengers' : 'm.crew.with')}</b>
          <ul className="me-crew">
            {rows.map((p) => {
              const name = p.name ?? p.displayName;
              return (
                <li key={`${p.displayName}-${p.state}`} className={pending && p.state === 'asked' ? 'me-stack' : 'me-crew-row'}>
                  <span>
                    {pending && p.state === 'asked'
                      ? t('m.b4.askedRow', { name })
                      : pending && p.state === 'confirmed'
                        ? t('m.b4.aboardRow', { name })
                        : t(`m.crew.p.${p.state}`, { name, d0: p.joinedOn ? sayDay(p.joinedOn, lang) : '' })}
                    {driver && p.state === 'invited' ? <InvitedWhen invitedAt={p.invitedAt} remindedAt={p.remindedAt} lang={lang} /> : null}
                    {p.state === 'asked' && p.startOn ? ` ${t('m.r1.askedFrom', { date: sayDay(p.startOn, lang) })}` : ''}
                  </span>
                  {driver && p.state === 'asked' ? (
                    <span className={pending ? 'me-row' : 'me-row me-crew-act'}>
                      {pending ? (
                        canAsk ? (
                          <button className="pd-btn pri" disabled={busy} onClick={() => askPermit(p.displayName)} data-testid="take-along">
                            {t('m.b4.takeAlongPermit', { name: p.displayName })}
                          </button>
                        ) : null
                      ) : (
                        <button className="pd-btn pri" disabled={busy} onClick={() => answerAsk(p.displayName, 'accepted')} data-testid="take-along">
                          {t('m.dk.takeAlong')}
                        </button>
                      )}
                      <button className="pd-btn" disabled={busy} onClick={() => answerAsk(p.displayName, 'declined')}>
                        {t('m.dk.decline')}
                      </button>
                    </span>
                  ) : driver && (p.state === 'confirmed' || p.state === 'invited') ? (
                    sure === name ? (
                      <span className="me-row me-crew-act">
                        <button className="pd-btn" disabled={busy} onClick={() => remove(name)}>
                          {t(p.state === 'invited' ? 'm.crew.withdrawYes' : 'm.crew.removeYes')}
                        </button>
                        <button className="pd-btn" onClick={() => setSure(null)}>
                          {t('m.veh.cancel')}
                        </button>
                      </span>
                    ) : (
                      <button className="pd-btn pd-btn-s me-crew-act" onClick={() => setSure(name)}>
                        {t(p.state === 'invited' ? 'm.crew.withdraw' : 'm.crew.remove')}
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : driver ? (
        <span className="pd-k">{t('m.crew.noneYet')}</span>
      ) : null}
      {pending && canAsk && rows.some((p) => p.state === 'confirmed') ? (
        <button className="pd-btn pri" disabled={busy} onClick={() => askPermit()}>
          {t('m.b4.askPermitNow')}
        </button>
      ) : null}
      {driver && !pending && crew.seatsLeft > 0 ? <span className="pd-k">{t('m.crew.inviteMore')}</span> : null}
      {driver && !pending && remindable(crew) && crew.crew.permitRequestId ? <RemindCrew requestId={crew.crew.permitRequestId} crew={crew} /> : null}
      {daysOff.length && driver ? <span className="pd-k">{t('m.b4.daysOff', { days: daysOff.map((d) => sayDay(d, lang)).join(', ') })}</span> : null}
      {!driver
        ? daysOff.map((d) => (
            <div key={d} className="me-row">
              <span>{t('m.b4.driverAway', { name: crew.driver.name, d0: lang === 'fr' || lang === 'it' ? fmtDay(d, lang, { weekday: 'long', day: 'numeric', month: 'long' }) : sayDay(d, lang) })}</span>
              <a className="pd-btn pd-btn-s" href={to.days('book', d)}>
                {t('m.b4.bookThatDay')}
              </a>
            </div>
          ))
        : null}
      {!driver && crew.leavesOn ? null : !driver ? (
        sure === 'me' ? (
          <div className="me-stack">
            <label className="me-stack">
              <span>{t('m.b4.leaveOn')}</span>
              <DateField value={lastDay || today} min={today} onChange={(e) => setLastDay(e.target.value)} />
              <small className="pd-k">{t('m.b4.leaveHelp')}</small>
            </label>
            <div className="me-row">
              <button className="pd-btn" disabled={busy} onClick={leave}>
                {t('m.crew.leaveYes')}
              </button>
              <button className="pd-btn" onClick={() => setSure(null)}>
                {t('m.veh.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <button className="pd-btn" onClick={() => setSure('me')}>
            {t('m.crew.leave')}
          </button>
        )
      ) : crew.crew.grantId && today ? (
        <div className="me-stack" data-testid="not-driving">
          <div className="me-row">
            {daysOff.includes(tomorrow) ? null : (
              <button className="pd-btn" disabled={busy} onClick={() => notDriving(tomorrow)}>
                {t('m.b4.notDrivingTomorrow')}
              </button>
            )}
            <label className="me-row">
              <span className="pd-k">{t('m.b4.notDrivingOn')}</span>
              <DateField value={offDay} min={today} onChange={(e) => setOffDay(e.target.value)} aria-label={t('m.b4.notDrivingOn')} />
            </label>
            <button className="pd-btn" disabled={busy || !offDay || daysOff.includes(offDay)} onClick={() => notDriving(offDay)}>
              {t('m.b4.tell')}
            </button>
          </div>
          <small className="pd-k">{t('m.b4.notDrivingHelp')}</small>
        </div>
      ) : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}

const remindable = (c: MyCrew) => c.passengers.some((p) => p.state === 'invited');
