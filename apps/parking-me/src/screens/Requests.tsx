import { useEffect, useState } from 'react';
import type { MyRequest, ProofInput } from '@pareto/parking/contract';
import { grantText, type Grant, type Offer, type SlotType } from '@pareto/parking';
import { href, Show, StatusChip, UnreadBadge, useHashPath, useI18n, useRoute, WaitingPill } from '@pareto/parking-ui';
import { Payments } from './Payments.js';
import { requestStatus } from '../lib/status.js';
import { fmtDay, useAct, useSay } from '../lib/ui.js';
import { CarpoolCrew, CarpoolInvitations } from './Carpool.js';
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
  const [, focus] = useHashPath();
  const res = useRoute('GET /api/me/requests', {});
  const offers = useRoute('GET /api/offers', {});
  const clock = useRoute('GET /api/demo/clock', {});
  const now = clock.state === 'ok' ? clock.data.now : new Date().toISOString();
  const grants = useRoute('GET /api/me/grants', {});
  const company = useRoute('GET /api/company', {});
  // T6: the company's slots, to name a booked slot ("Night shift").
  const slots = company.state === 'ok' ? (company.data.company.config?.slotTypes ?? []) : [];
  const [done, setDone] = useState<string | null>(null);
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : '';
  const offerList = offers.state === 'ok' ? offers.data.offers : [];
  useEffect(() => {
    if (focus && focus !== 'payments' && res.state === 'ok') document.getElementById(`req-${focus}`)?.scrollIntoView({ block: 'start' });
  }, [focus, res.state]);
  // P7: Requests / Payments ("What I pay and receive", M10) at #requests/payments.
  const [, sub] = useHashPath();
  const payments = sub === 'payments';
  const tabs = (
    <nav aria-label={t('m.pay.tab')} style={{ display: 'flex', gap: 12 }}>
      <a href={href('requests')} aria-current={payments ? undefined : 'page'}>
        {payments ? t('m.pay.tabRequests') : <b>{t('m.pay.tabRequests')}</b>}
      </a>
      <a href={href('requests/payments')} aria-current={payments ? 'page' : undefined} data-testid="tab-payments">
        {payments ? <b>{t('m.pay.tab')}</b> : t('m.pay.tab')}
      </a>
    </nav>
  );
  if (payments)
    return (
      <>
        <header className="me-head">
          <div>
            {tabs}
            <h1>{t('m.pay.title')}</h1>
          </div>
        </header>
        <Payments today={today} />
      </>
    );
  return (
    <>
      <header className="me-head">
        <div>
          {tabs}
          <div className="pd-k">{t('m.requests.sub')}</div>
          <h1>{t('m.requests.title')}</h1>
        </div>
      </header>
      <CarpoolInvitations />
      {done ? (
        <p role="status" className="pd-card me-ok">
          {done}
        </p>
      ) : null}
      <Show res={res}>
        {(rs) => (
          <>
            {rs.length === 0 ? (
              <p className="pd-k">
                {t('m.req.none')} <a href={href('offers')}>{t('m.req.seeOffers')}</a>
              </p>
            ) : null}
            {rs.map((r) => (
              <RequestCard key={r.request.id} r={r} all={rs} offer={offerList.find((o) => o.id === r.request.offerId)} grants={grants.state === 'ok' ? grants.data : []} slots={slots} today={today} now={now} onDone={setDone} />
            ))}
          </>
        )}
      </Show>
    </>
  );
}

/**
 * P3: the desk's terms and changes on a grant of this request: a document still to send, a
 * suspension, the plate at the gate, and each change in the same words the desk read.
 */
function GrantTerms({ g, today }: { g: Grant; today: string }) {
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

function RequestCard({ r, all, offer, grants, slots = [], today, now, onDone }: { r: MyRequest; all: MyRequest[]; offer?: Offer; grants: Grant[]; slots?: SlotType[]; today: string; now: string; onDone(text: string): void }) {
  const { t, l, lang } = useI18n();
  const say = useSay();
  const [appealing, setAppealing] = useState(false);
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [text, setText] = useState('');
  const { busy, error, run } = useAct();
  const q = r.request;
  // T18: the thread opens by itself when the desk wrote something new or waits on an answer.
  const [talk, setTalk] = useState<boolean | null>(null);
  const showTalk = talk ?? ((r.unread ?? 0) > 0 || r.waitingOn === 'employee');
  const s = requestStatus(r, { today, ...(offer ? { offer } : {}), grants, offerOfRequest: (id) => all.find((x) => x.request.id === id)?.offer.name });
  const endedOn = endedEarly(grants, r);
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
          <StatusChip status={s.status} label={t(`m.reqStatus.${s.status}`)} />
        </span>
      </div>
      <span className="pd-k">{[t('m.req.sent', { date: fmtDay(q.createdAt.slice(0, 10), lang, long) }), when, part].filter(Boolean).join(' · ')}</span>
      <span className="me-req-now">{say(s.main)}</span>
      {s.appeal ? <span className="pd-k">{say(s.appeal)}</span> : null}
      {s.reason ? <span className="me-req-reason">{t('m.rq.deskSaid', { text: s.reason })}</span> : null}
      {s.period ? <span className="pd-k">{say(s.period)}</span> : null}
      {s.next ? <span className="pd-k">{say(s.next)}</span> : null}
      {endedOn ? <span className="pd-k">{say({ key: endedOn < today ? 'm.rq.endedOn' : 'm.rq.endsOn', dates: [endedOn] })}</span> : null}
      {grants.filter((g) => g.requestId === q.id && (g.endedOn ?? g.to) >= today).map((g) => <GrantTerms key={g.id} g={g} today={today} />)}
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
          {score.parts.map((p) => (
            <div key={p.field} className="me-score-row">
              <span>{t(`m.field.${p.field}`)}</span>
              <span className="pd-bar" aria-hidden="true">
                <span style={{ width: `${p.max ? (p.points / p.max) * 100 : 0}%`, background: 'var(--accent)' }} />
              </span>
              <span className="pd-k">
                {p.points}/{p.max}
              </span>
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
              <a key={n.offerId} className="me-chip" href={n.offerId === 'occasional' ? href('book', 'book') : href('offers', n.offerId)}>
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
            if (text.trim().length < 10) return;
            void run(
              (c) => c.call('POST /api/me/requests/:id/appeal', { params: { id: q.id }, body: { text: text.trim(), ...(files.length ? { proofs: files } : {}) } }),
              () => {
                setAppealing(false);
                onDone(t('m.rq.doneAppeal', { name: offerName }));
              },
            );
          }}
        >
          <label>
            <span>{t('m.req.appealWhy')}</span>
            <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
            <small className="pd-k">{t('m.req.appealHelp')}</small>
          </label>
          <Attachments kind="other" value={files} onChange={setFiles} />
          <div className="me-row">
            <button className="pd-btn pri" type="submit" disabled={busy || text.trim().length < 10}>
              {t('m.req.appealSend')}
            </button>
            <button className="pd-btn" type="button" onClick={() => setAppealing(false)}>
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
          {s.askAgain ? (
            <a className="pd-btn" href={s.askAgain === 'book' ? href('book', 'book') : href('offers', q.offerId)}>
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
              {showTalk ? t('m.msg.hide') : t('m.msg.write')}
            </button>
          ) : null}
        </div>
      )}
      {showTalk ? <RequestMessages r={r} onDone={onDone} /> : null}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}
