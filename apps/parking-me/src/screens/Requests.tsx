import { useState } from 'react';
import type { MyRequest, ProofInput } from '@pareto/parking/contract';
import { href, Show, StatusChip, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtDay, useAct } from '../lib/ui.js';
import { Attachments } from '../lib/upload.js';

/**
 * E5: my requests, newest first: status, the sentence the decision gives (one I can check), my
 * rank when waitlisted and the score parts when there are some, the next best options after a
 * refusal or on the waitlist, appeal and cancel.
 */
export function Requests() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/requests', {});
  const users = useRoute('GET /api/demo/users', {});
  const nameOf = (id: string) => (users.state === 'ok' ? users.data.employees.find((e) => e.id === id)?.name : undefined) ?? t('m.req.colleague');
  return (
    <Show res={res}>
      {(rs) => (
        <>
          <header className="me-head">
            <div>
              <div className="pd-k">{t('m.requests.sub')}</div>
              <h1>{t('m.requests.title')}</h1>
            </div>
          </header>
          {rs.length === 0 ? (
            <p className="pd-k">
              {t('m.req.none')} <a href={href('offers')}>{t('m.req.seeOffers')}</a>
            </p>
          ) : null}
          {rs.map((r) => (
            <RequestCard key={r.request.id} r={r} nameOf={nameOf} />
          ))}
        </>
      )}
    </Show>
  );
}

const OPEN = new Set(['submitted', 'needsCheck', 'waitlisted']);

function RequestCard({ r, nameOf }: { r: MyRequest; nameOf(id: string): string }) {
  const { t, l, lang } = useI18n();
  const [appealing, setAppealing] = useState(false);
  const [files, setFiles] = useState<ProofInput[]>([]);
  const [text, setText] = useState('');
  const { busy, error, run } = useAct();
  const q = r.request;
  const when = q.period
    ? t('m.req.period', { from: fmtDay(q.period.from, lang, { day: 'numeric', month: 'short', year: 'numeric' }), to: fmtDay(q.period.to, lang, { day: 'numeric', month: 'short', year: 'numeric' }) })
    : q.dates?.length
      ? q.dates.map((d) => fmtDay(d, lang)).join(', ')
      : '';
  const sentence = q.decision ? l(q.decision.sentence) : r.rank ? l(r.rank) : t(`m.req.waiting.${q.status}`);
  const score = q.placement?.score;
  const canAppeal = (q.status === 'refused' || q.status === 'waitlisted') && !q.appeal;
  return (
    <section className="pd-card me-stack">
      <div className="me-opt-head">
        <b>{l(r.offer.name)}</b>
        <StatusChip status={q.status} label={t(`m.reqStatus.${q.status}`)} />
      </div>
      <span className="pd-k">{[t('m.req.sent', { date: fmtDay(q.createdAt.slice(0, 10), lang, { day: 'numeric', month: 'short', year: 'numeric' }) }), when].filter(Boolean).join(' · ')}</span>
      <span>{sentence}</span>
      {q.decision && r.rank && l(r.rank) !== sentence ? <span className="pd-k">{l(r.rank)}</span> : null}
      {score ? (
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
      {q.carpool ? (
        <ul className="me-ul">
          {q.carpool.partners.map((p) => (
            <li key={p.employeeId}>{t(p.confirmed ? 'm.req.partnerOk' : 'm.req.partnerWaiting', { name: nameOf(p.employeeId) })}</li>
          ))}
        </ul>
      ) : null}
      {q.appeal ? <span className="pd-banner">{t('m.req.appealSent', { date: fmtDay(q.appeal.at.slice(0, 10), lang) })}</span> : null}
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
            void run((c) => c.call('POST /api/me/requests/:id/appeal', { params: { id: q.id }, body: { text: text.trim(), ...(files.length ? { proofs: files } : {}) } }), () => setAppealing(false));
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
      ) : (
        <div className="me-row">
          {canAppeal ? (
            <button className="pd-btn" onClick={() => setAppealing(true)}>
              {t('m.req.appeal')}
            </button>
          ) : null}
          {OPEN.has(q.status) ? (
            <button className="pd-btn" disabled={busy} onClick={() => void run((c) => c.call('POST /api/me/requests/:id/cancel', { params: { id: q.id } }))}>
              {t('m.req.cancel')}
            </button>
          ) : null}
        </div>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </section>
  );
}
