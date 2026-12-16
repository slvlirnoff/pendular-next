/**
 * Messages on a request (T18), shared by the desk task card (A2) and the employee request card
 * (E5): who wrote, what kind (question, document asked, space offered), the answer to an offered
 * space, and who answers next. Each app puts its own composer below as `children`.
 *
 * Opening the thread marks the other side's messages read, then refreshes the views so the
 * unread badges drop.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RequestMessage } from '@pareto/parking';
import type { MessageThread } from '@pareto/parking/contract';
import { useApi, useRoute } from '../api.js';
import { useI18n } from '../i18n.js';
import { fmtStamp, spaceLabel } from '../words.js';
import { formatChf } from './Money.js';

export interface RequestThreadProps {
  requestId: string;
  viewer: 'desk' | 'employee';
  /** Name of an author id (employee or desk user); the employee app never gets desk user ids. */
  authorName(by: string): string;
  carParkName(id: string): string;
  /** A day as the app writes it. */
  fmtDay(date: string): string;
  /** May the viewer mark messages read (HR and finance only look). */
  canMark?: boolean;
  /** The employee answers an offered space. */
  onAnswer?(m: RequestMessage, answer: 'accepted' | 'declined'): void;
  busy?: boolean;
  /** The composer. */
  children?: ReactNode;
  /** Called with the thread each time it loads (the composer needs the open asks). */
  onThread?(t: MessageThread): void;
}

export function RequestThread({ requestId, viewer, authorName, carParkName, fmtDay, canMark = true, onAnswer, busy, children, onThread }: RequestThreadProps) {
  const { t } = useI18n();
  const res = useRoute('GET /api/requests/:id/messages', { params: { id: requestId } });
  const { client, refresh } = useApi();
  const marked = useRef<string | null>(null);
  const thread = res.state === 'ok' ? res.data : null;
  useEffect(() => {
    if (thread) onThread?.(thread);
    if (!thread || !canMark || thread.unread === 0 || marked.current === `${requestId}:${thread.messages.length}`) return;
    marked.current = `${requestId}:${thread.messages.length}`;
    client.call('POST /api/requests/:id/messages/read', { params: { id: requestId } }).then(refresh, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, canMark, requestId]);

  return (
    <section className="pd-card pd-thread" aria-labelledby={`thread-${requestId}`}>
      <div className="pd-thread-head">
        <h2 id={`thread-${requestId}`}>{t('c.msg.title')}</h2>
        {thread?.waitingOn ? <WaitingPill side={thread.waitingOn} viewer={viewer} /> : null}
      </div>
      {res.state === 'error' ? <p className="pd-error">{res.error.message}</p> : null}
      {thread && thread.messages.length === 0 ? <p className="pd-k" style={{ margin: 0 }}>{t(viewer === 'desk' ? 'c.msg.noneDesk' : 'c.msg.noneEmployee')}</p> : null}
      {thread?.messages.length ? (
        <ol className="pd-msgs">
          {thread.messages.map((m) => (
            <Message key={m.id} m={m} viewer={viewer} authorName={authorName} carParkName={carParkName} fmtDay={fmtDay} {...(onAnswer ? { onAnswer } : {})} busy={!!busy} />
          ))}
        </ol>
      ) : null}
      {children}
    </section>
  );
}

/** "Waiting on you" / "Waiting on the employee" / "Waiting on the desk". */
export function WaitingPill({ side, viewer }: { side: 'desk' | 'employee'; viewer: 'desk' | 'employee' }) {
  const { t } = useI18n();
  const mine = side === viewer;
  return (
    <span className="pd-pill" style={mine ? { background: 'var(--signal-tint)', color: 'var(--signal)' } : { background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
      {t(mine ? 'c.msg.waitingOnYou' : side === 'desk' ? 'c.msg.waitingOnDesk' : 'c.msg.waitingOnEmployee')}
    </span>
  );
}

/** A count of unread messages, as a small badge. */
export function UnreadBadge({ n, label }: { n: number | undefined; label?: string }) {
  const { t } = useI18n();
  if (!n) return null;
  const text = label ?? t('c.msg.unread', { n });
  return (
    <span className="pd-unread" title={text} aria-label={text}>
      {n}
    </span>
  );
}

function Message({ m, viewer, authorName, carParkName, fmtDay, onAnswer, busy }: { m: RequestMessage; viewer: 'desk' | 'employee'; authorName(by: string): string; carParkName(id: string): string; fmtDay(d: string): string; onAnswer?: RequestThreadProps['onAnswer']; busy: boolean }) {
  const { t, lang } = useI18n();
  const own = m.from === viewer;
  const who = viewer === 'employee' ? (own ? t('c.msg.you') : t('c.msg.desk')) : m.from === 'desk' ? `${authorName(m.by)} · ${t('c.msg.desk')}` : authorName(m.by);
  const p = m.proposal;
  // R5 (N-04): declining asks to confirm first.
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={`pd-msg${own ? ' own' : ''}`}>
      <div className="pd-msg-head">
        <b>{who}</b>
        {m.kind !== 'text' ? <span className="pd-pill pd-msg-kind">{t(`c.msg.kind.${m.kind}`)}</span> : null}
        <span className="pd-k">{fmtStamp(m.at, lang)}</span>
      </div>
      {m.kind === 'askDocument' ? <div>{t('c.msg.askedFor', { document: t(`c.doc.${m.document ?? 'other'}`) })}</div> : null}
      {m.body ? <p className="pd-msg-body">{m.body}</p> : null}
      {m.attachments?.length ? (
        <ul className="pd-msg-files" aria-label={t('c.msg.files')}>
          {m.attachments.map((a) => (
            <li key={a.id}>📎 {a.fileName}</li>
          ))}
        </ul>
      ) : null}
      {p ? (
        <div className="pd-offer">
          <b>{p.spaceId ? t('c.msg.offerSpaceAt', { space: spaceLabel(p.spaceId, lang), carPark: carParkName(p.carParkId) }) : t('c.msg.offerAt', { carPark: carParkName(p.carParkId) })}</b>
          {p.otherSite ? <span className="pd-pill" data-testid="offer-other-site">{t('c.msg.otherSite', { site: p.otherSite })}</span> : null}
          {p.period ? <span>{t('c.msg.offerPeriod', { from: fmtDay(p.period.from), to: fmtDay(p.period.to) })}</span> : null}
          {p.dates?.length ? <span>{t('c.msg.offerDays', { days: p.dates.map(fmtDay).join(', ') })}</span> : null}
          {p.price ? <span data-testid="offer-price">{p.price.unit === 'free' || p.price.chf === 0 ? t('c.msg.offerFree') : t(`c.msg.offerPrice.${p.price.unit === 'year' ? 'year' : p.price.unit === 'day' ? 'day' : 'month'}`, { chf: formatChf(p.price.chf, lang) })}</span> : null}
          {m.answer ? (
            <span className={m.answer === 'accepted' ? 'pd-msg-ok' : 'pd-k'}>{t(`c.msg.answer.${m.answer}`, { date: m.answeredAt ? fmtStamp(m.answeredAt, lang) : '' })}</span>
          ) : viewer === 'employee' && onAnswer ? (
            confirm ? (
              <span role="group" aria-label={t('c.msg.declineAsk')} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>{t('c.msg.declineAsk')}</span>
                <button type="button" className="pd-btn" disabled={busy} onClick={() => (setConfirm(false), onAnswer(m, 'declined'))}>
                  {t('c.msg.declineYes')}
                </button>
                <button type="button" className="pd-btn ghost" disabled={busy} onClick={() => setConfirm(false)}>
                  {t('c.msg.declineNo')}
                </button>
              </span>
            ) : (
              <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="pd-btn pri" disabled={busy} onClick={() => onAnswer(m, 'accepted')}>
                  {t('c.msg.accept')}
                </button>
                <button type="button" className="pd-btn" disabled={busy} onClick={() => setConfirm(true)}>
                  {t('c.msg.decline')}
                </button>
              </span>
            )
          ) : (
            <span className="pd-k">{t('c.msg.answer.none')}</span>
          )}
        </div>
      ) : null}
      {m.kind === 'askDocument' && m.answer ? <span className="pd-msg-ok">{t('c.msg.docSent')}</span> : null}
      {own && m.readAt ? <span className="pd-k pd-msg-read">{t('c.msg.read', { date: fmtStamp(m.readAt, lang) })}</span> : null}
    </li>
  );
}
