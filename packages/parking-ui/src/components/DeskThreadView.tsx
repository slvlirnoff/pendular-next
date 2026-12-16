/**
 * P9: the person's general thread with the mobility desk ("Ask the desk", E7, and the desk's
 * person page, A13): T18's message look, not tied to a request. The employee reads "Mobility
 * desk", never the desk user (T14). Each app passes the thread and puts its composer below.
 */
import type { ReactNode } from 'react';
import type { DeskThread } from '@pareto/parking/contract';
import { useI18n } from '../i18n.js';
import { fmtStamp } from '../words.js';
import { WaitingPill } from './RequestThread.js';

export function DeskThreadView({ thread, viewer, authorName, title, children }: { thread: DeskThread | null; viewer: 'desk' | 'employee'; authorName(by: string): string; title?: string; children?: ReactNode }) {
  const { t, lang } = useI18n();
  return (
    <section className="pd-card pd-thread" aria-labelledby="desk-thread">
      <div className="pd-thread-head">
        <h2 id="desk-thread">{title ?? t('c.thread.title')}</h2>
        {thread?.waitingOn ? <WaitingPill side={thread.waitingOn} viewer={viewer} /> : null}
      </div>
      {thread && viewer === 'employee' && thread.answerWithinDays ? <p className="pd-k" style={{ margin: 0 }}>{t('c.thread.answerWithin', { n: thread.answerWithinDays })}</p> : null}
      {thread && thread.messages.length === 0 ? <p className="pd-k" style={{ margin: 0 }}>{t(viewer === 'desk' ? 'c.thread.noneDesk' : 'c.thread.noneEmployee')}</p> : null}
      {thread?.messages.length ? (
        <ol className="pd-msgs" data-testid="desk-thread">
          {thread.messages.map((m) => {
            const own = m.from === viewer;
            const who = viewer === 'employee' ? (own ? t('c.msg.you') : t('c.msg.desk')) : m.from === 'desk' ? `${authorName(m.by)} · ${t('c.msg.desk')}` : authorName(m.by);
            return (
              <li key={m.id} className={`pd-msg${own ? ' own' : ''}`}>
                <div className="pd-msg-head">
                  <b>{who}</b>
                  {m.topic ? <span className="pd-pill pd-msg-kind">{t(`c.thread.topic.${m.topic}`)}</span> : null}
                  <span className="pd-k">{fmtStamp(m.at, lang)}</span>
                </div>
                {m.body ? <p className="pd-msg-body">{m.body}</p> : null}
                {m.attachments?.length ? (
                  <ul className="pd-msg-files" aria-label={t('c.msg.files')}>
                    {m.attachments.map((a) => (
                      <li key={a.id}>📎 {a.fileName}</li>
                    ))}
                  </ul>
                ) : null}
                {own && m.readAt ? <span className="pd-k pd-msg-read">{t('c.msg.read', { date: fmtStamp(m.readAt, lang) })}</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
      {children}
    </section>
  );
}
