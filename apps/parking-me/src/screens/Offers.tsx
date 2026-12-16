import { useEffect, useState } from 'react';
import type { CompanySetup, HeldDay, MyOffer, ProofInput } from '@pareto/parking/contract';
import type { Grant, RuleCheck } from '@pareto/parking';
import { routeOf, type DocumentKind } from '@pareto/parking';
import { formatChf, Show, useApi, useI18n, useRoute, DateField, TimeField } from '@pareto/parking-ui';
import { useModules } from '../lib/modules.js';
import { categoryOf, OFFER_CATEGORIES, REQUEST_TYPES } from '@pareto/parking/contract';
import { AskRequestForm } from './AskRequest.js';
import { usePanes } from '../lib/layout.js';
import { to, useScreenPath } from '../lib/nav.js';
import { askWhere, asksPlate, asksStay, stayMax, switchAmount, switchGap, asksWishes, bikeItems, canPickStart, defaultPeriod, documentsAsked, emptyForm, firstPlate, visitorDays, givesUpFrom, moveCarPark, ranksCarParks, showsEvWish, missing, needsTick, priceLine, requestBody, sortOffers, windowOf, type GiveUp, type RequestForm } from '../lib/offers.js';
import { fmtClock, fmtDay, fmtMonth, sayDay, useAct } from '../lib/ui.js';
import { ProofField } from '../lib/upload.js';
import { addDays } from '@pareto/parking/dates';

const STATUS_LOOK: Record<MyOffer['status'], [string, string]> = {
  held: ['var(--accent-tint)', 'var(--accent)'],
  requested: ['var(--accent-tint)', 'var(--accent-dark)'],
  eligible: ['var(--accent-tint)', 'var(--accent-dark)'],
  notEligible: ['var(--bg-alt)', 'var(--text-muted)'],
};

/** E3: what I can ask for, why not when I can't, what I give up, and the request form. */
export function Offers() {
  const { t } = useI18n();
  const [, id] = useScreenPath();
  const res = useRoute('GET /api/me/offers', {});
  const company = useRoute('GET /api/company', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '2026-12-09';
  const { user } = useApi();
  const [sent, setSent] = useState<{ id: string; user: string; text: string; title?: string } | null>(null);
  // The confirmation belongs to one visit of one offer by one person.
  useEffect(() => setSent(null), [id, user]);
  const panes = usePanes();
  if (sent && sent.id === id && sent.user === user && !panes) return <Sent text={sent.text} {...(sent.title ? { title: sent.title } : {})} />;
  // A computer: the offers on the left, the one picked on the right (its address is the same).
  if (panes)
    return (
      <Show res={res}>
        {(offers) => (
          <Show res={company}>
            {(co) => {
              const sel = id ? offers.find((o) => o.offer.id === id) : undefined;
              return (
                <div className="me-panes">
                  <div className="me-pane">
                    <OfferList offers={offers} today={today} selected={sel?.offer.id} />
                  </div>
                  <div className="me-pane stick">
                    {sent && sent.id === id && sent.user === user ? (
                      <Sent text={sent.text} {...(sent.title ? { title: sent.title } : {})} />
                    ) : sel ? (
                      <OfferDetail key={sel.offer.id} m={sel} co={co} today={today} onSent={(text, title) => setSent({ id: sel.offer.id, user, text, ...(title ? { title } : {}) })} inPane />
                    ) : (
                      <p className="pd-card me-pane-empty">{t('m.dk.pickOffer')}</p>
                    )}
                  </div>
                </div>
              );
            }}
          </Show>
        )}
      </Show>
    );
  return (
    <Show res={res}>
      {(offers) => (
        <Show res={company}>
          {(co) => {
            const sel = id ? offers.find((o) => o.offer.id === id) : undefined;
            return sel ? <OfferDetail m={sel} co={co} today={today} onSent={(text, title) => setSent({ id: sel.offer.id, user, text, ...(title ? { title } : {}) })} /> : <OfferList offers={offers} today={today} />;
          }}
        </Show>
      )}
    </Show>
  );
}

function usePrice() {
  const { t, lang } = useI18n();
  return (m: MyOffer, carParkId?: string) => {
    // JM task 2: work and visitor requests go to a cost centre, not to the person.
    if (REQUEST_TYPES.includes(m.offer.type)) return t('m.rq.paidBy');
    const p = priceLine(m.offer, carParkId);
    if (!p) return '';
    const v = Object.fromEntries(Object.entries(p.params).map(([k, x]) => [k, typeof x === 'number' && ['chf', 'cap', 'lo', 'hi'].includes(k) ? formatChf(x, lang) : x]));
    return t(p.key, v);
  };
}

/** The window in a few words: closed (and what asking means), or when it opens (A1-01, A11-02). */
function useWindowText() {
  const { t, lang } = useI18n();
  return (m: MyOffer, today: string, short = false): string | null => {
    const w = windowOf(m, today);
    if (!w || w.open) return null;
    if (w.whenClosed === 'waitlistEnd') return t(short ? 'm.win.closedShort' : 'm.win.closedWaitlist', { d0: sayDay(w.closesOn ?? '', lang), d1: sayDay(w.runsOn ?? m.offer.calendar.runsOn ?? '', lang) });
    if (w.opensOn) {
      const next = new Date(Date.parse(`${w.opensOn.slice(0, 7)}-15T12:00:00Z`) + 31 * 86400000).toISOString().slice(0, 7);
      return t(short ? 'm.win.opensShort' : 'm.win.opens', { d0: sayDay(w.opensOn, lang), month: fmtMonth(next, lang) });
    }
    return null;
  };
}

function OfferList({ offers, today, selected }: { offers: MyOffer[]; today: string; selected?: string }) {
  const { t, l, lang } = useI18n();
  const mods = useModules();
  const win = useWindowText();
  const price = usePrice();
  const heldUntilText = useHeldUntilText();
  return (
    <>
      {/* JM task 2 (Cyprien 15 Dec): Ask for in three groups: benefits, work, visitors and services. */}
      {OFFER_CATEGORIES.map((cat) => {
        const list = sortOffers(offers).filter((m) => categoryOf(m.offer) === cat && (m.status !== 'held' || !!m.nextFrom) && askWhere(m.offer) !== 'release' && (m.offer.type !== 'carpool' || mods.carpool));
        if (!list.length) return null;
        return (
      <section key={cat} className="me-stack" data-category={cat}>
      <h2 className="me-h2">{t(`m.cat.${cat}`)}</h2>
      <div className="me-list">
        {/* N10: what I hold is under Mine; releasing a day lives in the calendar (Today, Other days). */}
        {/* R5 (N-05): a held one-off subsidy stays listed with the day it can be asked again. */}
        {list.map((m) => (
          <a key={m.offer.id} className={`pd-card me-offer me-pick${m.offer.id === selected ? ' on' : ''}`} href={to.offer(m.offer.id)} aria-current={m.offer.id === selected ? 'true' : undefined}>
            <div className="me-opt-head">
              <b>{l(m.offer.name)}</b>
              <span className="pd-pill" style={{ background: STATUS_LOOK[m.status][0], color: STATUS_LOOK[m.status][1] }}>
                {t(`m.status.${m.status}`)}
              </span>
            </div>
            <div className="pd-k">
              {[t(`m.process.${processKey(m.offer)}`), price(m), m.status === 'eligible' ? win(m, today, true) : null].filter(Boolean).join(' · ')}
              {m.status === 'notEligible' && m.reasons[0] ? ` · ${l(m.reasons[0])}` : ''}
            </div>
            {/* B3 (Y1): the motorbike ticket is open to all; its form asks for the plate. Days already held are listed. */}
            {m.offer.type === 'motorbike' && m.status === 'eligible' ? <div className="pd-k">{t('m.b3.motoPlate')}</div> : null}
            {m.heldDays?.length ? <div className="pd-k">{t('m.b3.heldDaysShort', { n: m.heldDays.length })}</div> : null}
            {m.heldUntil ? <div className="pd-k" data-testid="held-until">{heldUntilText(m)}</div> : null}
            {m.nextFrom ? <div className="pd-k" data-testid="next-from">{t('m.r5.nextFrom', { date: dayY(m.nextFrom, lang), n: m.offer.subsidy?.everyYears ?? 1 })}</div> : null}
          </a>
        ))}
      </div>
      </section>
        );
      })}
    </>
  );
}

/** Usage sim (run 3): this year's permit runs; the ask is for the period of the round now open. */
function useHeldUntilText() {
  const { t, lang } = useI18n();
  return (m: MyOffer): string => {
    const p = m.window?.period;
    return t('m.us.heldUntil', { date: dayY(m.heldUntil ?? '', lang), from: p ? dayY(p.from, lang) : '', to: p ? dayY(p.to, lang) : '' });
  };
}

/** R4 (E-15): an instant offer whose document the desk checks first is not "Instant". */
const processKey = (o: Pick<MyOffer['offer'], 'type' | 'process' | 'documents' | 'proofTiming'>) => (routeOf(o) === 'deskChecksFirst' ? 'deskReview' : o.process);

function OfferDetail({ m, co, today, onSent, inPane }: { m: MyOffer; co: CompanySetup; today: string; onSent(text: string, title?: string): void; inPane?: boolean }) {
  const { t, l, lang } = useI18n();
  const price = usePrice();
  const [asking, setAsking] = useState(false);
  const o = m.offer;
  const where = askWhere(o);
  const period = defaultPeriod(o, today);
  const win = useWindowText();
  const heldUntilText = useHeldUntilText();
  const w = windowOf(m, today);
  const windowText = m.status === 'eligible' ? win(m, today) : null;
  // Not open yet (monthly permit before the 15th): nothing to ask. Closed with a waitlist: asking still works.
  const notOpen = !!w && !w.open && !w.whenClosed;
  return (
    <>
      {inPane ? null : (
        <a href={m.status === 'held' ? to.mine() : to.offers()} className="me-back">
          ← {t(m.status === 'held' ? 'm.ben.mine' : 'm.ben.ask')}
        </a>
      )}
      <header className="me-head">
        <div>
          <div className="pd-k">{t(`m.status.${m.status}`)}</div>
          {inPane ? <h2 className="me-h2" style={{ fontSize: 20 }}>{l(o.name)}</h2> : <h1>{l(o.name)}</h1>}
        </div>
      </header>
      <section className="pd-card me-stack">
        <div>{l(o.description)}</div>
        <div className="pd-k">
          {/* Layout round 2 (M8): the price line is left out when the description already says it. */}
          {[l(o.description).includes(price(m)) ? null : price(m), t(`m.process.${processKey(o)}`), (w?.closesOn ?? o.calendar.closesOn) && (w?.runsOn ?? o.calendar.runsOn) ? t('m.offers.roundDates', { d0: sayDay((w?.closesOn ?? o.calendar.closesOn)!, lang), d1: sayDay((w?.runsOn ?? o.calendar.runsOn)!, lang) }) : null, o.calendar.runsAt ? t('m.offers.runsAt', { time: o.calendar.runsAt }) : null, o.quota?.perMonth ? t('m.offers.quota', { n: o.quota.perMonth }) : null]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {o.carParkIds.length ? <div className="pd-k">{t('m.offers.carParks', { list: o.carParkIds.map((id) => co.carParks.find((c) => c.id === id)?.name ?? id).join(', ') })}</div> : null}
        {period && where === 'form' && !REQUEST_TYPES.includes(o.type) && !canPickStart(o) && !asksStay(o) ? <div className="pd-k">{t('m.offers.period', { from: fmtDay(period.from, lang, { day: 'numeric', month: 'short', year: 'numeric' }), to: fmtDay(period.to, lang, { day: 'numeric', month: 'short', year: 'numeric' }) })}</div> : null}
        {o.process === 'tieredRound' && where === 'form' ? <div className="pd-k">{t('m.offers.roundExplain')}</div> : null}
      </section>
      {windowText ? (
        <section className="pd-card me-warn" role="note">
          {windowText}
        </section>
      ) : null}
      {m.checks?.length && m.status !== 'held' ? (
        // Y7: every condition of the offer, met or not, with the person's own value.
        <section className="pd-card me-stack" aria-label={t('m.offers.rules')}>
          <b>{t('m.offers.rules')}</b>
          <RuleChecks checks={m.checks} />
        </section>
      ) : m.status === 'notEligible' ? (
        <section className="pd-card me-stack">
          <b>{t('m.offers.whyNot')}</b>
          <ul className="me-ul">{m.reasons.length ? m.reasons.map((r, i) => <li key={i}>{l(r)}</li>) : <li>{t('m.offers.noReason')}</li>}</ul>
        </section>
      ) : null}
      {m.givesUp.length ? (
        <section className="pd-card me-warn">
          <b>{t('m.offers.givesUpTitle')}</b>
          <GivesUpList items={givesUpFrom(m, [], undefined)} pick={canPickStart(o) && !!m.earliestStart} />
          {m.earliestStart ? <div className="pd-k">{t('m.offers.switchHelp')}</div> : null}
          <ExclusivityNote offerId={o.id} />
        </section>
      ) : o.exclusivityGroupId || m.status !== 'notEligible' ? (
        <ExclusivityNote offerId={o.id} boxed />
      ) : null}
      {m.heldDays?.length ? <HeldDays m={m} /> : null}
      {m.heldUntil ? <p className="pd-k" data-testid="held-until">{heldUntilText(m)}</p> : null}
      {m.nextFrom ? <p className="pd-k">{t('m.r5.nextFrom', { date: dayY(m.nextFrom, lang), n: o.subsidy?.everyYears ?? 1 })}</p> : null}
      {m.status === 'held' ? (
        <HeldActions m={m} />
      ) : m.status === 'requested' ? (
        <a className="pd-btn" href={to.requests()}>{t('m.offers.seeRequest')}</a>
      ) : m.status === 'eligible' ? (
        where === 'book' ? (
          <a className="pd-btn pri" href={to.days('book')}>{t('m.offers.bookDay')}</a>
        ) : where === 'release' ? (
          <a className="pd-btn pri" href={to.days('release')}>{t('m.offers.releaseDays')}</a>
        ) : asking ? (
          REQUEST_TYPES.includes(o.type) ? <AskRequestForm m={m} co={co} today={today} onSent={onSent} /> : <RequestFormView m={m} co={co} today={today} onSent={onSent} />
        ) : m.surveyRequired ? (
          // G3 (process flows): the offer needs the commute survey first.
          <section className="pd-card me-warn me-stack" role="note">
            <span>{t('m.pf.surveyFirst')}</span>
            <a className="pd-btn pri" href={to.week()}>{t('m.pf.openSurvey')}</a>
          </section>
        ) : (
          <button className="pd-btn pri" disabled={notOpen} onClick={() => setAsking(true)}>{t('m.offers.ask', { name: l(o.name) })}</button>
        )
      ) : null}
    </>
  );
}

/** What asking gives up, by name, with the day a grant ends (A8-02). */
function GivesUpList({ items, pick }: { items: GiveUp[]; pick?: boolean }) {
  const { t, l, lang } = useI18n();
  const key = (g: GiveUp) => (!g.endsOn ? 'm.offers.givesUpRequest' : pick ? 'm.offers.givesUpGrantPick' : 'm.offers.givesUpGrant');
  return (
    <ul className="me-ul">
      {items.map((g, i) => (
        <li key={`${g.offerId}-${i}`}>{g.offerName ? t(key(g), { offer: l(g.offerName), d0: g.endsOn ? sayDay(g.endsOn, lang) : '' }) : l(g.sentence)}</li>
      ))}
    </ul>
  );
}

/** The exclusivity group the offer belongs to, in words, and what stays open anyway. */
function ExclusivityNote({ offerId, boxed }: { offerId: string; boxed?: boolean }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/offers', {});
  if (res.state !== 'ok') return null;
  const groups = res.data.exclusivityGroups.filter((g) => g.offerIds.includes(offerId));
  if (!groups.length) return null;
  const names = (ids: string[]) => ids.filter((x) => x !== offerId).map((x) => l(res.data.offers.find((o) => o.id === x)?.name)).join(', ');
  const body = groups.map((g) => (
    <div key={g.id} className="pd-k">
      {t(g.rule === 'oneOf' ? 'm.excl.oneOf' : 'm.excl.notSameMonth', { group: l(g.name), others: names(g.offerIds) })}
      {g.exception ? ` ${l(g.exception)}` : ''}
    </div>
  ));
  return boxed ? <section className="pd-card me-stack">{body}</section> : <>{body}</>;
}

/** B3 (Y1): days of a day offer already granted from today; the form below asks for more. */
function HeldDays({ m }: { m: MyOffer }) {
  const { t, lang } = useI18n();
  const ds = m.heldDays ?? [];
  return (
    <section className="pd-card me-stack">
      <b>{t('m.b3.heldDaysTitle')}</b>
      <ul className="me-ul">
        {ds.map((d, i) =>
          d.bookingId ? (
            <VisitorDay key={d.bookingId} d={d} />
          ) : (
            <li key={`${d.date}-${i}`}>{d.visitor ? t('m.b3.heldVisitor', { day: sayDay(d.date, lang), name: d.visitor }) : sayDay(d.date, lang)}</li>
          ),
        )}
      </ul>
      <span className="pd-k">{t(m.offer.type === 'visitor' ? 'm.b3.heldMoreVisitor' : 'm.b3.heldMore')}</span>
    </section>
  );
}

/** sim-world-1: a visitor day: its plate (given later, the day before) and cancel. */
function VisitorDay({ d }: { d: HeldDay }) {
  const { t, lang } = useI18n();
  const { busy, error, run } = useAct();
  const [mode, setMode] = useState<'view' | 'plate' | 'cancel'>('view');
  const [plate, setPlate] = useState(d.plate ?? '');
  const id = d.bookingId!;
  const line = [t('m.b3.heldVisitor', { day: sayDay(d.date, lang), name: d.visitor ?? '' }), d.plate ?? t('m.w1.noPlate'), d.arrivedAt ? t('m.w1.arrived', { time: fmtClock(d.arrivedAt) }) : (d.arrival ?? '')].filter(Boolean).join(' · ');
  return (
    <li className="me-stack">
      <span>{line}</span>
      {mode === 'view' ? (
        <span className="pd-row">
          <button type="button" className="pd-linkbtn" onClick={() => setMode('plate')}>
            {t('m.w1.plate')}
          </button>
          <button type="button" className="pd-linkbtn" onClick={() => setMode('cancel')}>
            {t('m.w1.cancelDay')}
          </button>
        </span>
      ) : mode === 'plate' ? (
        <span className="pd-row">
          <input value={plate} placeholder="VD 000 000" onChange={(e) => setPlate(e.target.value)} autoComplete="off" aria-label={t('m.w1.plate')} />
          <button type="button" className="pd-btn pd-btn-s pri" disabled={busy} onClick={() => void run((c) => c.call('PUT /api/me/bookings/:id/visitor', { params: { id }, body: { plate: plate.trim() } }), () => setMode('view'))}>
            {t('m.w1.save')}
          </button>
        </span>
      ) : (
        <span className="pd-row">
          <span>{t('m.w1.confirmCancel')}</span>
          <button type="button" className="pd-btn pd-btn-s danger" disabled={busy} onClick={() => void run((c) => c.call('DELETE /api/me/bookings/:id', { params: { id } }), () => setMode('view'))}>
            {t('m.w1.yesCancel')}
          </button>
          <button type="button" className="pd-btn pd-btn-s" onClick={() => setMode('view')}>
            {t('m.w1.keep')}
          </button>
        </span>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </li>
  );
}

function HeldActions({ m }: { m: MyOffer }) {
  const { t } = useI18n();
  if (m.offer.type === 'yearlyPermit' || m.offer.type === 'monthlyPermit' || m.offer.type === 'carpool')
    return <a className="pd-btn pri" href={to.days('release')}>{t('m.offers.releaseDays')}</a>;
  return <p className="pd-k">{t('m.offers.held')}</p>;
}


function RequestFormView({ m, co, today, onSent }: { m: MyOffer; co: CompanySetup; today: string; onSent(text: string, title?: string): void }) {
  const { t, l, lang } = useI18n();
  const o = m.offer;
  const [f, setF] = useState<RequestForm>(() => emptyForm(o, today));
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useAct();
  const grants = useRoute('GET /api/me/grants', {});
  const vres = useRoute('GET /api/me/vehicles', {});
  const vehicles = vres.state === 'ok' ? vres.data : [];
  // The motorbike ticket offers the motorbike, the other forms the car.
  const ownVehicles = vehicles.filter((v) => (o.type === 'motorbike') === (v.kind === 'motorbike'));
  // K3: the declared car fills the plate once the vehicles load.
  useEffect(() => {
    if (vres.state === 'ok' && !f.plate && asksPlate(o)) setF((x) => ({ ...x, plate: firstPlate(vres.data, o.type === 'motorbike') }));
  }, [vres.state]);
  // R1: the carpool permit always takes a first day (from tomorrow); a switch from its earliest start.
  const pick = canPickStart(o) && (!!m.earliestStart || o.type === 'carpool');
  const minStart = m.earliestStart ?? addDays(today, 1);
  const giving = givesUpFrom(m, grants.state === 'ok' ? grants.data : [], pick ? f.start : undefined);
  const tick = needsTick(m, giving);
  const w = windowOf(m, today);
  const miss = missing(m, f, giving);
  const set = (p: Partial<RequestForm>) => setF({ ...f, ...p });
  const setProof = (kind: DocumentKind, p: ProofInput | undefined) => set({ proofs: [...f.proofs.filter((x) => x.kind !== kind), ...(p ? [p] : [])] });
  const submit = () => {
    setTried(true);
    if (miss.length) return;
    if (o.type === 'visitor') {
      const plate: object = f.visitorPlate.trim() ? { plate: f.visitorPlate.trim().toUpperCase() } : {};
      const arrival: object = f.visitorArrival ? { arrival: f.visitorArrival } : {};
      // B8 (Y9, E-07): a visitor space granted at once reads "Booked", not "Request sent".
      // sim-world-1: a last day books every working day up to it in one go.
      const days = visitorDays(f);
      let booked = false;
      void run(
        async (c) => {
          const out = await c.call('POST /api/me/bookings', { body: { carParkId: f.carParkId, dates: days, part: 'full', visitor: f.visitor.trim(), ...plate, ...arrival } });
          booked = out.length > 0 && out.every((b) => b.status === 'granted');
        },
        () =>
          booked
            ? onSent(days.length > 1 ? t('m.w1.visitorBookedDays', { name: f.visitor.trim(), n: days.length, d0: fmtDay(days[0]!, lang), d1: fmtDay(days[days.length - 1]!, lang) }) : t('m.b8.visitorBooked', { name: f.visitor.trim(), day: fmtDay(f.date, lang) }), t('m.b8.booked'))
            : onSent(t('m.form.sentVisitor', { name: f.visitor.trim(), day: fmtDay(f.date, lang) })),
      );
      return;
    }
    void run(async (c) => {
      const r = await c.call('POST /api/me/requests', { body: requestBody(m, { ...f, understood: tick && f.understood }, today) });
      // An open request: what happens next comes from the same routing as the form's line and the card (R2, A7-04).
      const open = r.status === 'submitted' || r.status === 'needsCheck';
      const said = [r.status === 'waitlisted' && r.placement ? t('m.form.next.waitlistedRank', { name: l(o.name), n: r.placement.rank }) : open ? t(`m.next.${routeOf(o, r)}`, { name: l(o.name) }) : r.status === 'granted' && routeOf(o) !== 'instantSpotCheck' ? t('m.r4.next.granted', { name: l(o.name) }) : t(`m.form.next.${r.status}`, { name: l(o.name) })];
      if (r.switchFrom) said.push(t('m.form.next.switch', { offer: l(giving.find((g) => g.offerId === r.switchFrom!.offerId)?.offerName) || r.switchFrom.offerId, d0: sayDay(r.switchFrom.endsOn, lang) }));
      onSent(said.join(' '));
    });
  };
  return (
    <form
      className="pd-card me-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <b>{t('m.form.title', { name: l(o.name) })}</b>
      {ranksCarParks(o) ? (
        <CarParkRanking o={o} co={co} prefs={f.carParkPrefs} onChange={(carParkPrefs) => set({ carParkPrefs, carParkId: carParkPrefs[0] ?? '' })} />
      ) : o.carParkIds.length > 1 ? (
        <label>
          <span>{t('m.form.carPark')}</span>
          <select className="pd-select" value={f.carParkId} onChange={(e) => set({ carParkId: e.target.value })}>
            {o.carParkIds.map((id) => {
              const cp = co.carParks.find((c) => c.id === id);
              const chf = o.price?.byCarPark?.[id];
              return (
                <option key={id} value={id}>
                  {cp?.name ?? id}
                  {chf != null ? ` · ${formatChf(chf, lang)}` : ''}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}
      {o.type === 'motorbike' && ownVehicles.length ? (
        // R4 (E-17): several days at once in the calendar, as occasional days.
        <a className="pd-btn" href={to.days('book', 'motorbike')} data-testid="moto-calendar">
          {t('m.r4.moto.calendar')}
        </a>
      ) : null}
      {o.type === 'motorbike' ? (
        <label>
          <span>{t('m.form.date')}</span>
          <DateField required value={f.date} min={today} onChange={(e) => set({ date: e.target.value })} />
        </label>
      ) : null}
      {o.type === 'visitor' ? (
        <>
          <label>
            <span>{t('m.form.visitor')}</span>
            <input value={f.visitor} onChange={(e) => set({ visitor: e.target.value })} autoComplete="off" />
          </label>
          <label>
            <span>{t('m.form.visitorPlate')}</span>
            <input value={f.visitorPlate} placeholder="VD 000 000" onChange={(e) => set({ visitorPlate: e.target.value })} autoComplete="off" />
          </label>
          <label>
            <span>{t('m.form.date')}</span>
            <DateField required value={f.date} min={today} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label>
            <span>{t('m.w1.visitorUntil')}</span>
            <DateField value={f.visitorUntil} min={f.date || today} onChange={(e) => set({ visitorUntil: e.target.value })} />
          </label>
          <label>
            <span>{t('m.b8.visitorArrival')}</span>
            <TimeField value={f.visitorArrival} onChange={(e) => set({ visitorArrival: e.target.value })} />
          </label>
        </>
      ) : null}
      {asksPlate(o) ? (
        <label>
          <span>{t(o.type === 'motorbike' ? 'm.form.plateMoto' : 'm.form.plate')}</span>
          {ownVehicles.length && ownVehicles.some((v) => v.plate === f.plate) ? (
            <select className="pd-select" value={f.plate} onChange={(e) => set({ plate: e.target.value })}>
              {ownVehicles.map((v) => (
                <option key={v.plate} value={v.plate}>
                  {t('m.veh.line', { plate: v.plate, kind: t(`m.veh.kind.${v.kind}`) })}
                </option>
              ))}
            </select>
          ) : (
            <input value={f.plate} placeholder="VD 123456" onChange={(e) => set({ plate: e.target.value })} autoComplete="off" />
          )}
          <small className="pd-k">
            {o.type === 'motorbike' && !ownVehicles.length ? t('m.form.plateMotoHelp') : <>{t(ownVehicles.length ? 'm.form.plateFromVehicles' : 'm.form.plateHelp')} <a href={to.vehicles()}>{t('m.form.plateEdit')}</a></>}
          </small>
        </label>
      ) : null}
      {/* B3 (QW11): the charger wish needs an EV or plug-in hybrid on My vehicles; say how to get it. */}
      {asksWishes(o) && !showsEvWish(o, vehicles) ? (
        <small className="pd-k">
          {t('m.b3.evHint')} <a href={to.vehicles()}>{t('m.form.plateEdit')}</a>
        </small>
      ) : null}
      {showsEvWish(o, vehicles) ? (
        <label className="me-check">
          <input type="checkbox" checked={f.ev} onChange={(e) => set({ ev: e.target.checked })} />
          <span>
            {t('m.wish.ev')}
            <br />
            <small className="pd-k">{t('m.wish.evHelp')}</small>
          </span>
        </label>
      ) : null}
      {o.declaredFields.includes('dependants') ? (
        <label>
          <span>{t('m.form.dependants')}</span>
          <input type="number" min={0} max={9} value={f.dependants} onChange={(e) => set({ dependants: Math.max(0, Number(e.target.value) || 0) })} />
          <small className="pd-k">{t('m.form.dependantsHelp')}</small>
        </label>
      ) : null}
      {o.declaredFields.includes('reducedMobility') ? (
        <label className="me-check">
          <input type="checkbox" checked={f.reducedMobility} onChange={(e) => set({ reducedMobility: e.target.checked })} />
          <span>
            {t('m.form.reducedMobility')}
            <br />
            <small className="pd-k">{t('m.wish.rmHelp')}</small>
          </span>
        </label>
      ) : null}
      {o.type === 'carpool' ? <CarpoolFormNote /> : null}
      {o.type === 'bikeSubsidy' ? (
        <>
          <fieldset>
            <legend>{t('m.form.bikeItem')}</legend>
            {bikeItems(o).map(({ item, cap }) => (
              <label key={item} className="me-check">
                <input type="radio" name="bike-item" checked={f.item === item} onChange={() => set({ item })} />
                <span>{t(`m.form.item.${item}`, { cap: cap ?? '' })}</span>
              </label>
            ))}
          </fieldset>
          <label>
            <span>{t('m.form.invoiceDate')}</span>
            <DateField required value={f.invoiceDate} max={today} onChange={(e) => set({ invoiceDate: e.target.value })} />
            <small className="pd-k">{t('m.form.invoiceDateHelp')}</small>
          </label>
        </>
      ) : null}
      {asksStay(o) ? <StayFields o={o} f={f} today={today} set={set} /> : null}
      {documentsAsked(o, f).map((d) => (
        <ProofField key={d} kind={d} label={t(`m.doc.${d}`)} value={f.proofs.find((p) => p.kind === d)} onChange={(p) => setProof(d, p)} />
      ))}
      {pick ? (
        <label>
          <span>{t('m.form.start')}</span>
          <DateField required value={f.start} min={minStart} onChange={(e) => set({ start: e.target.value, understood: false })} />
          <small className="pd-k">{giving.some((g) => g.endsOn) ? t('m.form.startHelpSwitch', { d0: sayDay(giving.find((g) => g.endsOn)!.endsOn!, lang) }) : t('m.form.startHelp')}</small>
          {/* M2: not a calendar-year permit. */}
          {o.type === 'carpool' ? <small className="pd-k" data-testid="carpool-runs">{t('m.ben.crewUntil')}</small> : null}
        </label>
      ) : null}
      {pick ? <SwitchMoney m={m} start={f.start} today={today} grants={grants.state === 'ok' ? grants.data : []} /> : null}
      {tick ? (
        <label className="me-check">
          <input type="checkbox" checked={f.understood} onChange={(e) => set({ understood: e.target.checked })} />
          <span>
            {giving.length
              ? t('m.form.understoodGive', {
                  list: giving.map((g) => (g.offerName ? t(g.endsOn ? 'm.offers.givesUpGrant' : 'm.offers.givesUpRequest', { offer: l(g.offerName), d0: g.endsOn ? sayDay(g.endsOn, lang) : '' }) : l(g.sentence))).join(' '),
                })
              : w && !w.open && w.whenClosed === 'waitlistEnd'
                ? t('m.form.understoodLate')
                : t('m.form.understoodRound', { d0: sayDay(w?.runsOn ?? o.calendar.runsOn ?? '', lang) })}
          </span>
        </label>
      ) : null}
      {tried && miss.length ? (
        <ul className="me-ul pd-error" role="alert">
          {miss.map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="pd-error">{error}</p> : null}
      <button className="pd-btn pri" type="submit" disabled={busy}>
        {o.type === 'visitor' ? t('m.form.sendVisitor') : t('m.form.send')}
      </button>
      <small className="pd-k">{w && !w.open && w.whenClosed === 'waitlistEnd' ? t('m.form.after.late') : t(`m.route.${routeOf(o)}`)}</small>
    </form>
  );
}

function Sent({ text, title }: { text: string; title?: string }) {
  const { t } = useI18n();
  return (
    <section className="pd-card me-stack me-done" role="status">
      <b>{title ?? t('m.form.sent')}</b>
      <span>{text}</span>
      <a href={to.requests()}>{t('m.form.seeRequests')}</a>
      <a href={to.offers()}>{t('m.ben.ask')}</a>
    </section>
  );
}

/** K3: car parks in order of preference; the round gives the first with room at the person's rank. */
function CarParkRanking({ o, co, prefs, onChange }: { o: MyOffer['offer']; co: CompanySetup; prefs: string[]; onChange(p: string[]): void }) {
  const { t, lang } = useI18n();
  return (
    <fieldset>
      <legend>{t('m.wish.carParks')}</legend>
      <ol className="me-ul" style={{ gap: 6 }}>
        {prefs.map((id, i) => {
          const cp = co.carParks.find((c) => c.id === id);
          const chf = o.price?.byCarPark?.[id];
          return (
            <li key={id}>
              <span className="me-row" style={{ justifyContent: 'space-between' }}>
                <span>
                  {cp?.name ?? id}
                  {chf != null ? <span className="pd-k"> · {formatChf(chf, lang)}</span> : null}
                </span>
                <span className="me-row">
                  <button type="button" className="pd-btn" style={{ minHeight: 30, padding: '2px 10px' }} disabled={i === 0} aria-label={t('m.wish.up', { name: cp?.name ?? id })} onClick={() => onChange(moveCarPark(prefs, id, -1))}>
                    ↑
                  </button>
                  <button type="button" className="pd-btn" style={{ minHeight: 30, padding: '2px 10px' }} disabled={i === prefs.length - 1} aria-label={t('m.wish.down', { name: cp?.name ?? id })} onClick={() => onChange(moveCarPark(prefs, id, 1))}>
                    ↓
                  </button>
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <small className="pd-k">{t('m.wish.carParksHelp')}</small>
    </fieldset>
  );
}

/** K3: the carpool permit is for a driver who opted in; passengers are invited after sending. */
function CarpoolFormNote() {
  const { t } = useI18n();
  const profile = useRoute('GET /api/me/carpool/profile', {});
  const p = profile.state === 'ok' ? profile.data : null;
  const driver = !!p?.optedIn && p.role !== 'passenger' && !!p.plate;
  return (
    <fieldset>
      <legend>{t('m.form.partners')}</legend>
      {driver ? (
        <small className="pd-k">
          {t('m.form.partnersHelp')} <a href={to.carpool()}>{t('m.cpp.seeMatches')}</a>
        </small>
      ) : (
        <div className="pd-banner">
          {t('m.wish.carpoolFirst')} <a href={to.carpoolProfile()}>{t('m.crew.optIn')}</a>
        </div>
      )}
    </fieldset>
  );
}

/** Y7: an offer's conditions for the person: ✓ met, ✗ not met, … waiting for the desk; "one of these" with its branches. */
export function RuleChecks({ checks }: { checks: RuleCheck[] }) {
  const { t, l } = useI18n();
  const line = (k: RuleCheck, i: number) => {
    const state = k.met ? 'met' : k.pending ? 'pending' : 'notMet';
    return (
      <li key={i} className={`me-rule me-rule-${state}`}>
        <span className="me-rule-mark" aria-hidden="true">{k.met ? '✓' : k.pending ? '…' : '✗'}</span>
        <span>
          <span>{l(k.text)}</span>
          {k.yours ? <span className="pd-k"> · {l(k.yours)}</span> : null}
          <span className="me-sr"> ({t(`m.offers.${state}`)})</span>
          {k.anyOf ? <ul className="me-rules">{k.anyOf.map(line)}</ul> : null}
        </span>
      </li>
    );
  };
  return <ul className="me-rules">{checks.map(line)}</ul>;
}

/** B6: a day in words with its year ("Thu 14 Jan 2027"): these dates often cross a year. */
const dayY = (d: string, lang: Parameters<typeof fmtDay>[1]) => fmtDay(d, lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(/,/g, '');

/** B6 (Y3): From and Until of a temporary stay, up to the offer's longest stay; the certificate must cover them. */
function StayFields({ o, f, today, set }: { o: MyOffer['offer']; f: RequestForm; today: string; set(p: Partial<RequestForm>): void }) {
  const { t, lang } = useI18n();
  const max = f.start ? stayMax(o, f.start) : undefined;
  const n = f.start && f.until && f.until >= f.start ? Math.round((Date.parse(f.until) - Date.parse(f.start)) / 86_400_000) + 1 : 0;
  return (
    <>
      <label>
        <span>{t('m.b6.from')}</span>
        <DateField required value={f.start} min={today} onChange={(e) => set({ start: e.target.value, ...(f.until && f.until < e.target.value ? { until: '' } : {}) })} />
      </label>
      <label>
        <span>{t('m.b6.until')}</span>
        <DateField required value={f.until} min={f.start || today} {...(max ? { max } : {})} onChange={(e) => set({ until: e.target.value })} />
        <small className="pd-k">
          {t('m.b6.stayHelp', { n: o.maxStayDays ?? 0 })}
          {max ? ` ${t('m.b6.latest', { day: dayY(max, lang) })}` : ''}
          {n ? ` ${t('m.b6.days', { n })}` : ''}
        </small>
      </label>
    </>
  );
}

/** B6 (Y8): what the PT subsidy pays from the start picked (prorated by day), its first payslip, and days with nothing before it. */
function SwitchMoney({ m, start, today, grants }: { m: MyOffer; start: string; today: string; grants: Grant[] }) {
  const { t, lang } = useI18n();
  const offers = useRoute('GET /api/offers', {});
  const pay = switchAmount(m, start, today);
  const gap = switchGap(start, grants, offers.state === 'ok' ? offers.data.offers : [], today);
  if (!pay && !gap) return null;
  return (
    <div className="me-stack" role="status">
      {pay ? (
        <span>
          {pay.prorated
            ? t('m.b6.switchProrated', { chf: chf2(pay.heldChf, lang), from: dayY(pay.from, lang), to: dayY(pay.lastDay, lang), rate: chf2(pay.rateChf, lang) })
            : t('m.b6.switchYear', { rate: chf2(pay.rateChf, lang) })}{' '}
          {t('m.b6.monthly', { chf: chf2(pay.monthlyChf, lang) })}
          {pay.firstPay ? ` ${t('m.b6.firstPay', { day: dayY(pay.firstPay.payOn, lang) })}` : ''}
        </span>
      ) : null}
      {gap ? <span className="pd-error">{t('m.b6.gap', { from: dayY(gap.from, lang), to: dayY(gap.to, lang) })}</span> : null}
    </div>
  );
}

/** B6: an amount with its cents when it has some ("CHF 30.40"). */
function chf2(x: number, lang: Parameters<typeof formatChf>[1]): string {
  return formatChf(x, lang, Number.isInteger(x) ? {} : { decimals: 2 });
}
