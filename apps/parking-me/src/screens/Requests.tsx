import { useEffect, useState, type ReactNode } from 'react';
import type { MyRequest, ProofInput } from '@pareto/parking/contract';
import { companyConfigOf, grantText, withPlaceSlots, type Grant, type Offer, type SlotType } from '@pareto/parking';
import { formatChf, Show, StatusChip, UnreadBadge, useI18n, useRoute, WaitingPill } from '@pareto/parking-ui';
import { payableFor } from '@pareto/parking/proofs';
import { invoiceOf, itemCapOf } from '@pareto/parking';
import { to, useScreenPath } from '../lib/nav.js';
import { usePanes } from '../lib/layout.js';
import { requestsWaiting } from '../lib/waiting.js';
import { requestStatus } from '../lib/status.js';
import { fmtDay, useAct, useSay } from '../lib/ui.js';
import { CarpoolCrew } from './Carpool.js';
import { Attachments } from '../lib/upload.js';
import { RequestMessages } from './RequestMessages.js';

/**
 * E5: my requests, newest first. Each card is built from one model (R3, lib/status.ts): the
 * state (kept during an appeal), where the appeal stands, the desk's reason once, what happens
 * next, the documents in the state of the decision, then rank and score parts, the next best
 * options, and the actions the offer allows (appeal, or ask again), cancel with a confirm.
 */
export function Requests() {
  const { t } = useI18n();
  // P5: a news card links to one request (#/requests/R-…): it scrolls into view once loaded.
  const [, focus, sub] = useScreenPath();
  const panes = usePanes();
  const res = useRoute('GET /api/me/requests', {});
  const offers = useRoute('GET /api/offers', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const now = clock.state === 'ok' ? clock.data.now : new Date().toISOString();
  const grants = useRoute('GET /api/me/grants', {});
  const company = useRoute('GET /api/company', {});
  // T6: the slots the car parks sell, to name a booked slot ("Night shift").
  const slots = company.state === 'ok' ? withPlaceSlots(companyConfigOf(company.data.company), company.data).slotTypes : [];
  const [done, setDone] = useState<string | null>(null);
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const offerList = offers.state === 'ok' ? offers.data.offers : [];
  useEffect(() => {
    if (focus && res.state === 'ok' && !panes) document.getElementById(`req-${focus}`)?.scrollIntoView({ block: 'start' });
  }, [focus, res.state, panes]);
  // 11 Dec: the outcome of an action shows where the person is looking, not only at the top of a long list.
  useEffect(() => {
    if (done) document.getElementById('req-done')?.scrollIntoView({ block: 'nearest' });
  }, [done]);
  const openAppeal = sub === 'appeal' ? focus : undefined;
  return (
    <>
      {done ? (
        <p role="status" className="pd-card me-ok" id="req-done">
          {done}
        </p>
      ) : null}
      <Show res={res}>
        {(rs) =>
          panes && rs.length ? (
            <RequestPanes rs={rs} focus={focus} render={(r) => <RequestCard key={r.request.id} r={r} all={rs} offer={offerList.find((o) => o.id === r.request.offerId)} grants={grants.state === 'ok' ? grants.data : []} slots={slots} today={today} now={now} onDone={setDone} openAppeal={openAppeal === r.request.id} />} today={today} grants={grants.state === 'ok' ? grants.data : []} offers={offerList} />
          ) : (
          <>
            {rs.length === 0 ? (
              <p className="pd-k">
                {t('m.req.none')} <a href={to.offers()}>{t('m.req.seeOffers')}</a>
              </p>
            ) : null}
            {rs.map((r) => (
              <RequestCard key={r.request.id} r={r} all={rs} offer={offerList.find((o) => o.id === r.request.offerId)} grants={grants.state === 'ok' ? grants.data : []} slots={slots} today={today} now={now} onDone={setDone} openAppeal={openAppeal === r.request.id} />
            ))}
          </>
          )
        }
      </Show>
    </>
  );
}

/**
 * A computer: the requests as a list on the left (those that need me first), the one picked on the
 * right; the address is the phone's (#benefits/requests/<id>).
 */
function RequestPanes({ rs, focus, render, today, grants, offers }: { rs: MyRequest[]; focus?: string; render(r: MyRequest): ReactNode; today: string; grants: Grant[]; offers: Offer[] }) {
  const { t, l, lang } = useI18n();
  const waiting = new Set(requestsWaiting(rs).map((r) => r.request.id));
  const sorted = [...rs].sort((a, b) => Number(waiting.has(b.request.id)) - Number(waiting.has(a.request.id)));
  const sel = rs.find((r) => r.request.id === focus) ?? sorted[0]!;
  return (
    <div className="me-panes">
      <div className="me-pane" role="list">
        {sorted.map((r) => {
          const s = requestStatus(r, { today, ...(offers.find((o) => o.id === r.request.offerId) ? { offer: offers.find((o) => o.id === r.request.offerId)! } : {}), grants, offerOfRequest: (id) => rs.find((x) => x.request.id === id)?.offer.name });
          const on = r.request.id === sel.request.id;
          return (
            <a key={r.request.id} role="listitem" className={`pd-card me-stack me-pick${on ? ' on' : ''}`} href={to.requests(r.request.id)} aria-current={on ? 'true' : undefined} data-testid="request-row">
              <span className="me-opt-head">
                <b>{l(r.offer.name)}</b>
                <span className="me-row">
                  {waiting.has(r.request.id) ? <span className="pd-unread pd-tabs-b" title={t('m.dk.needsYou')}>!</span> : null}
                  <StatusChip status={s.status} label={t(`m.reqStatus.${s.chip ?? s.status}`)} />
                </span>
              </span>
              <span className="pd-k">{t('m.req.sent', { date: fmtDay(r.request.createdAt.slice(0, 10), lang, { day: 'numeric', month: 'short', year: 'numeric' }) })}</span>
            </a>
          );
        })}
      </div>
      <div className="me-pane stick">{render(sel)}</div>
    </div>
  );
}

/**
 * P3: the desk's terms and changes on a grant of this request: a document still to send, a
 * suspension, the plate at the gate, and each change in the same words the desk read.
 */
export function GrantTerms({ g, today }: { g: Grant; today: string }) {
  const { t, l, lang } = useI18n();
  const c = g.condition;
  const doc = c ? c.text?.trim() || t(`m.doc.${c.document}`) : '';
  // The first line repeats the decision, review dates are the desk's own, and a suspension has its own line above.
  const changes = (g.changes ?? []).filter((x) => x.text.key !== 'grant.change.granted' && x.action !== 'review' && x.action !== 'suspend');
  return (
    <>
      {c && !c.metAt ? <span className="me-req-reason">{t('m.p3.condition', { date: fmtDay(c.by, lang), doc })}</span> : null}
      {c?.metAt ? <span className="pd-k">{t('m.p3.conditionMet', { doc })}</span> : null}
      {(g.suspensions ?? []).filter((s) => s.to >= today).map((s) => (
        <span key={s.from} className="pd-k">{t('m.p3.suspended', { from: fmtDay(s.from, lang), to: fmtDay(s.to, lang) })}</span>
      ))}
      {changes.length ? (
        <ul className="me-ul" aria-label={t('m.p3.changes')}>
          {changes.map((x, i) => (
            <li key={i}>{l(grantText(x.text, today))}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** The day a granted period ends before its planned end (a switch, a permit given back). */
function endedEarly(grants: Grant[], r: MyRequest): string | undefined {
  // A grant the desk withdrew says so in its decision ("Withdrawn on …", R2); one never held has no end day.
  if (r.request.status === 'refused') return undefined;
  const g = grants.find((x) => x.requestId === r.request.id && x.endedOn);
  return g?.endedOn && g.endedOn < g.to && g.endedOn >= g.from ? g.endedOn : undefined;
}

/** An appeal says why in at least this many characters (the desk reads it). */
const APPEAL_MIN = 10;

function RequestCard({ r, all, offer, grants, slots = [], today, now, onDone, openAppeal = false }: { r: MyRequest; all: MyRequest[]; offer?: Offer; grants: Grant[]; slots?: SlotType[]; today: string; now: string; onDone(text: string): void; openAppeal?: boolean }) {
  const { t, l, lang } = useI18n();
  const say = useSay();
  const [appealing, setAppealing] = useState(false);
  // What is missing shows once the person presses Send, next to the field (a greyed button said nothing).
  const [tried, setTried] = useState(false);
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [text, setText] = useState('');
  // 11 Dec: "my address on record is wrong" in the appeal: the stated address goes to the desk with it.
  const [wrongAddr, setWrongAddr] = useState(false);
  const [addr, setAddr] = useState({ address: '', postcode: '', town: '', note: '' });
  const { busy, error, run } = useAct();
  const q = r.request;
  // T18: the thread opens by itself when the desk wrote something new or waits on an answer.
  const [talk, setTalk] = useState<boolean | null>(null);
  const showTalk = talk ?? ((r.unread ?? 0) > 0 || r.waitingOn === 'employee');
  const s = requestStatus(r, { today, ...(offer ? { offer } : {}), grants, offerOfRequest: (id) => all.find((x) => x.request.id === id)?.offer.name });
  const endedOn = endedEarly(grants, r);
  // 11 Dec: a link from My grants, while it can still be appealed, (#benefits/requests/<id>/appeal) opens the form.
  useEffect(() => {
    if (openAppeal && s.canAppeal) setAppealing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAppeal]);
  const long = { day: 'numeric', month: 'short', year: 'numeric' } as const;
  const when = q.period
    ? t('m.req.period', { from: fmtDay(q.period.from, lang, long), to: fmtDay(q.period.to, lang, long) })
    : q.dates?.length
      ? q.dates.map((d) => fmtDay(d, lang)).join(', ')
      : '';
  // T6: the slot's own name; the older day part when the company list does not have it.
  const slot = q.slotId && q.slotId !== 'full' ? slots.find((x) => x.id === q.slotId) : undefined;
  const part = slot ? l(slot.label) : q.part && q.part !== 'full' ? t(`m.part.${q.part}`) : '';
  const score = q.placement?.score;
  // P9: a long leave names what it suspends.
  const offerName = q.kind === 'suspension' ? `${t('m.p9.ev.longLeave')} · ${l(r.offer.name)}` : l(r.offer.name);
  const cancel = () =>
    void run(
      (c) => c.call('POST /api/me/requests/:id/cancel', { params: { id: q.id } }),
      () => {
        setConfirming(false);
        onDone(t(s.cancel === 'booking' ? 'm.rq.doneCancelBooking' : 'm.rq.doneCancel', { name: offerName }));
      },
    );
  return (
    <section className="pd-card me-stack" id={`req-${r.request.id}`} aria-label={offerName}>
      <div className="me-opt-head">
        <b>{offerName}</b>
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <UnreadBadge n={r.unread} label={t('m.msg.tabUnread', { n: r.unread ?? 0 })} />
          {r.waitingOn === 'employee' ? <WaitingPill side="employee" viewer="employee" /> : null}
          <StatusChip status={s.status} label={t(`m.reqStatus.${s.chip ?? s.status}`)} />
        </span>
      </div>
      <span className="pd-k">{[t('m.req.sent', { date: fmtDay(q.createdAt.slice(0, 10), lang, long) }), when, part].filter(Boolean).join(' · ')}</span>
      <span className="me-req-now">{say(s.main)}</span>
      {/* U5 (B2): who made it, for whom, and each day's outcome when the days differ. */}
      {r.byDesk ? <span className="pd-k">{t(r.byHr ? 'm.ben.byHr' : 'm.ben.byDesk')}</span> : null}
      {r.visitor ? <span className="pd-k">{[t('m.ben.visitor', { name: r.visitor }), r.visitorArrival ? t('m.r4.arrives', { time: r.visitorArrival }) : ''].filter(Boolean).join(', ')}</span> : null}
      {offer?.type === 'bikeSubsidy' && q.status !== 'cancelled' ? <BikeAmount offer={offer} r={q} /> : null}
      {r.days && new Set(r.days.map((d) => d.state)).size > 1 ? (
        <span className="pd-k">{r.days.map((d) => `${fmtDay(d.date, lang)} ${t(`m.ben.day.${d.state}`)}`).join(' · ')}</span>
      ) : null}
      {s.appeal ? <span className="pd-k">{say(s.appeal)}</span> : null}
      {s.reason ? <span className="me-req-reason">{t('m.rq.deskSaid', { text: s.reason })}</span> : null}
      {s.period ? <span className="pd-k">{say(s.period)}</span> : null}
      {s.next ? <span className="pd-k">{say(s.next)}</span> : null}
      {endedOn ? <span className="pd-k">{say({ key: endedOn < today ? 'm.rq.endedOn' : 'm.rq.endsOn', dates: [endedOn] })}</span> : null}
      {/* N10: a running grant's terms are under Benefits, Mine (one place). */}
      {s.proofs.length ? (
        <ul className="me-ul" aria-label={t('m.rq.proofs')}>
          {s.proofs.map((p) => (
            <li key={p.id}>
              {t(`m.doc.${p.kind}`)} · {p.fileName}: {t(`m.rq.proof.${p.state}`, { date: fmtDay(p.uploadedAt.slice(0, 10), lang) })}
              {p.note ? ` (${p.note})` : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {score && q.status !== 'cancelled' ? (
        <div className="me-score" aria-label={t('m.req.score', { n: score.total })}>
          {score.parts.map((p, i) => (
            <div key={p.field} className="me-score-row">
              {/* Y7: the part in words with the person's value ("PT takes 2.4 times as long as the car: 20.8 of 50 points"). */}
              <span>{r.scoreWords?.[i] ? l(r.scoreWords[i]!) : t(`m.field.${p.field}`)}</span>
              <span className="pd-bar" aria-hidden="true">
                <span style={{ width: `${p.max ? (p.points / p.max) * 100 : 0}%`, background: 'var(--accent)' }} />
              </span>
              {r.scoreWords?.[i] ? null : (
                <span className="pd-k">
                  {p.points}/{p.max}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {q.crewId ? <CarpoolCrew r={q} /> : null}
      {r.nextBest.length ? (
        <div className="me-stack">
          <span className="pd-k">{t('m.req.nextBest')}</span>
          <div className="me-row">
            {r.nextBest.map((n) => (
              <a key={n.offerId} className="me-chip" href={n.offerId === 'occasional' ? to.days('book') : to.offer(n.offerId)}>
                {l(n.sentence)}
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {appealing ? (
        <form
          className="me-form"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (text.trim().length < APPEAL_MIN || (wrongAddr && (!addr.address.trim() || !addr.town.trim()))) return;
            void run(
              (c) => c.call('POST /api/me/requests/:id/appeal', { params: { id: q.id }, body: { text: text.trim(), ...(files.length ? { proofs: files } : {}), ...(wrongAddr && addr.address.trim() && addr.town.trim() ? { address: { address: addr.address.trim(), postcode: addr.postcode.trim(), town: addr.town.trim(), ...(addr.note.trim() ? { note: addr.note.trim() } : {}) } } : {}) } }),
              () => {
                setAppealing(false);
                onDone(t('m.rq.doneAppeal', { name: offerName }));
              },
            );
          }}
        >
          <label>
            <span>{t('m.req.appealWhy')}</span>
            <textarea rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-invalid={tried && text.trim().length < APPEAL_MIN} />
            <small className="pd-k">{t('m.req.appealHelp')}</small>
            {tried && text.trim().length < APPEAL_MIN ? <span className="pd-error" data-testid="appeal-too-short">{t('m.pf.appealTooShort', { n: APPEAL_MIN })}</span> : null}
          </label>
          <label className="me-check">
            <input type="checkbox" checked={wrongAddr} onChange={(e) => setWrongAddr(e.target.checked)} data-testid="appeal-wrong-address" />
            <span>{t('m.req.appealAddr')}</span>
          </label>
          {wrongAddr ? (
            <>
              <small className="pd-k">{t('m.req.appealAddrHelp')}</small>
              <label>
                <span className="pd-k">{t('m.addr.street')}</span>
                <input value={addr.address} onChange={(e) => setAddr({ ...addr, address: e.target.value })} autoComplete="street-address" required />
              </label>
              <div className="me-postrow">
                <label>
                  <span className="pd-k">{t('m.addr.postcode')}</span>
                  <input value={addr.postcode} onChange={(e) => setAddr({ ...addr, postcode: e.target.value })} inputMode="numeric" pattern="\d{4}" autoComplete="postal-code" />
                </label>
                <label>
                  <span className="pd-k">{t('m.addr.town')}</span>
                  <input value={addr.town} onChange={(e) => setAddr({ ...addr, town: e.target.value })} autoComplete="address-level2" required />
                </label>
              </div>
              {tried && (!addr.address.trim() || !addr.town.trim()) ? <span className="pd-error">{t('m.pf.appealAddrMissing')}</span> : null}
              <label>
                <span className="pd-k">{t('m.ag.note')}</span>
                <input value={addr.note} onChange={(e) => setAddr({ ...addr, note: e.target.value })} maxLength={500} />
              </label>
            </>
          ) : null}
          <Attachments kind="other" value={files} onChange={setFiles} />
          {error ? (
            <span className="pd-error" role="alert">
              {error}
            </span>
          ) : null}
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={busy} aria-busy={busy}>
              {busy ? t('m.pf.appealSending') : t('m.req.appealSend')}
            </button>
            <button className="pd-btn" type="button" disabled={busy} onClick={() => setAppealing(false)}>
              {t('m.req.back')}
            </button>
          </div>
        </form>
      ) : confirming ? (
        <div className="me-confirm" role="alertdialog" aria-label={t('m.rq.confirmTitle')}>
          <span>{t(s.cancel === 'booking' ? 'm.rq.confirmCancelBooking' : 'm.rq.confirmCancel', { name: offerName })}</span>
          <div className="me-row">
            <button className="pd-btn danger" disabled={busy} onClick={cancel}>
              {t(s.cancel === 'booking' ? 'm.rq.yesCancelBooking' : 'm.rq.yesCancel')}
            </button>
            <button className="pd-btn" disabled={busy} onClick={() => setConfirming(false)}>
              {t('m.rq.keep')}
            </button>
          </div>
        </div>
      ) : (
        <div className="me-row">
          {s.canAppeal ? (
            <button className="pd-btn" onClick={() => setAppealing(true)}>
              {t('m.req.appeal')}
            </button>
          ) : null}
          {r.grantAppeal ? <span className="pd-k">{t(r.grantAppeal.action === 'end' ? 'm.pf.appealEnd' : 'm.pf.appealMove', { date: fmtDay(r.grantAppeal.until, lang) })}</span> : null}
          {s.askAgain ? (
            <a className="pd-btn" href={s.askAgain === 'book' ? to.days('book') : to.offer(q.offerId)}>
              {t('m.rq.askAgain')}
            </a>
          ) : null}
          {s.cancel ? (
            <button className="pd-btn" disabled={busy} onClick={() => setConfirming(true)}>
              {t(s.cancel === 'booking' ? 'm.rq.cancelBooking' : 'm.req.cancel')}
            </button>
          ) : null}
          {q.status !== 'cancelled' || showTalk ? (
            <button className="pd-btn" aria-expanded={showTalk} onClick={() => setTalk(!showTalk)}>
              {showTalk ? t('m.msg.hide') : t('m.ben.messages')}
            </button>
          ) : null}
        </div>
      )}
      {showTalk ? <RequestMessages r={r} onDone={onDone} /> : null}
      {error && !appealing ? <span className="pd-error" role="alert">{error}</span> : null}
    </section>
  );
}

/** R4 (E-15): a bike subsidy's amount: the invoice and what is paid, or the most it can be. */
function BikeAmount({ offer, r }: { offer: Offer; r: MyRequest['request'] }) {
  const { t, lang } = useI18n();
  const inv = invoiceOf(r.proofs);
  const pay = inv ? payableFor(offer, inv) : null;
  const cap = itemCapOf(offer, inv?.item);
  if (pay && inv?.amountChf !== undefined) return <span data-testid="bike-amount">{t(pay.capped ? 'm.r4.bike.paidCapped' : 'm.r4.bike.paid', { amount: formatChf(inv.amountChf, lang), chf: formatChf(pay.chf, lang) })}</span>;
  if (offer.subsidy?.fixedChf !== undefined) return <span data-testid="bike-amount">{formatChf(offer.subsidy.fixedChf, lang)}</span>;
  return cap !== undefined ? <span data-testid="bike-amount">{t('m.r4.bike.upTo', { cap: formatChf(cap, lang) })}</span> : null;
}
