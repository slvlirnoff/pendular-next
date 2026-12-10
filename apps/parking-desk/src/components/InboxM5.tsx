/**
 * P4 (M5): what the inbox adds to the requests waiting on the desk: four tiles, the requests
 * waiting on employees (with "remind all"), what falls due this week, calls to follow up, desk
 * threads, and the "last contact" cell of each row.
 */
import { useState } from 'react';
import type { Inbox, LastContact } from '@pareto/parking/contract';
import { href, StatTile, StatTiles, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { tr } from '../lib/task.js';

export type InboxView = 'needs' | 'waiting' | 'due' | 'followUps' | 'messages';

/** The signed-in desk user's id, to say "you" on the last contact. */
function useDeskUserId(): string | null {
  const me = useRoute('GET /api/me', {});
  return me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.id : null;
}

/** N2: the inbox's work tiles in one row, all the same size; each opens its list below. */
export function InboxTiles({ inbox, view, onView }: { inbox: Inbox; view: InboxView; onView(v: InboxView): void }) {
  const { t } = useI18n();
  const tl = inbox.tiles;
  if (!tl) return null;
  const threads = inbox.threads ?? [];
  const unread = threads.reduce((a, x) => a + (x.unread ?? 0), 0);
  return (
    <StatTiles label={t('d.m5.tiles')}>
      <StatTile label={t('d.m5.needsYou')} value={tl.needsYou.total} sub={t('d.m5.dueToday', { n: tl.needsYou.dueToday })} active={view === 'needs'} onClick={() => onView('needs')} />
      <StatTile label={t('d.m5.waiting')} value={tl.waitingOnEmployees.total} sub={t('d.m5.overDays', { n: tl.waitingOnEmployees.overDays, days: tl.waitingOnEmployees.days })} active={view === 'waiting'} onClick={() => onView('waiting')} />
      <StatTile label={t('d.m5.dueWeek')} value={tl.dueThisWeek.total} sub={t('d.m5.dueSub', { c: tl.dueThisWeek.conditions, r: tl.dueThisWeek.reviews, e: tl.dueThisWeek.ends })} active={view === 'due'} onClick={() => onView('due')} />
      <StatTile label={t('d.m5.followUps')} value={tl.followUps.total} sub={t('d.m5.followUpsSub')} active={view === 'followUps'} onClick={() => onView('followUps')} />
      <StatTile label={t('d.m5.threads')} value={threads.length} sub={t('d.b3.inbox.unread', { n: unread })} active={view === 'messages'} onClick={() => onView('messages')} {...(unread ? { tone: 'warn' as const } : {})} />
    </StatTiles>
  );
}

/** A person's name that opens their person page (desk-wide rule: the name is the link). */
export function PersonName({ id, name, at }: { id: string; name: string; at?: string }) {
  return (
    <a className="dk-person-link" href={at ? href('people', id, at) : href('people', id)}>
      {name}
    </a>
  );
}

/** "Call · today 09:12 · you", "2 unread · “why was 14 Dec…”", or the e-mail logged. */
export function LastContactCell({ c, today }: { c: LastContact | undefined; today: string }) {
  const { t, lang } = useI18n();
  const meId = useDeskUserId();
  if (!c) return <span className="pd-k">{t('d.m5.noContact')}</span>;
  const when = c.at.slice(0, 10) === today ? t('d.m5.todayAt', { time: fmtDateTime(c.at, lang).split(', ').pop() ?? '' }) : fmtDateTime(c.at, lang);
  const who = c.direction === 'in' ? t('d.m5.fromThem') : c.by === meId ? t('d.m5.you') : c.by;
  return (
    <div style={{ minWidth: 140 }}>
      <div>
        <b>{t(`d.m5.channel.${c.channel}`)}</b> · {when}
      </div>
      <div className="pd-k">
        {who}
        {c.unread ? ` · ${t('d.inbox.unreadN', { n: c.unread })}` : ''}
      </div>
      {c.excerpt ? (
        <div className="pd-k" style={{ fontStyle: 'italic', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.excerpt}>
          “{c.excerpt}”
        </div>
      ) : null}
    </div>
  );
}

/** Requests whose next move is the employee's, oldest first, with "remind all". */
export function WaitingList({ inbox }: { inbox: Inbox }) {
  const { t, l, lang } = useI18n();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const [saved, setSaved] = useState<string | null>(null);
  const rows = inbox.waiting ?? [];
  const remind = async (ids: string[]) => {
    const r = await run('POST /api/desk/remind', { body: { requestIds: ids } });
    if (r) setSaved([t('d.m5.reminded', { n: r.reminded.length }), ...(r.skipped.length ? [t('d.m5.skipped', { n: r.skipped.length })] : [])].join(' '));
  };
  return (
    <section className="pd-card" aria-labelledby="m5-waiting" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 8px', flexWrap: 'wrap' }}>
        <h2 id="m5-waiting">
          {t('d.m5.waiting')} <span className="pd-k">{rows.length}</span>
        </h2>
        {rows.length && !readOnly ? (
          <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void remind(rows.map((w) => w.requestId))}>
            {t('d.m5.remindAll')}
          </button>
        ) : null}
      </div>
      <p className="pd-k" style={{ margin: '0 16px 8px' }}>{t('d.m5.waitingHint')}</p>
      {saved ? <div className="dk-note" role="status" style={{ margin: '0 16px 8px' }}>{saved}</div> : null}
      {error ? <p className="pd-error" style={{ margin: '0 16px 8px' }}>{error}</p> : null}
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.col.employee')}</th>
              <th>{t('d.col.request')}</th>
              <th>{t('d.m5.col.what')}</th>
              <th>{t('d.m5.col.since')}</th>
              <th>{t('d.m5.col.reminded')}</th>
              <th>
                <span className="dk-sr">{t('d.rounds.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.requestId}>
                <td>
                  <PersonName id={w.employee.id} name={w.employee.name} />
                  <div className="pd-k">{w.employee.department}</div>
                </td>
                <td>{l(w.offer.name)}</td>
                <td>
                  {tr(t, w.what)}
                  {w.withdrawOn ? <div className="pd-k">{t('d.m5.withdrawOn', { date: fmtDate(w.withdrawOn, lang) })}</div> : null}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {fmtDate(w.since, lang)}
                  <div className="pd-k">{t('d.m5.daysAgo', { n: w.days })}</div>
                </td>
                <td className="pd-k">{w.remindedAt ? fmtDateTime(w.remindedAt, lang) : '–'}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {!readOnly ? (
                    <button type="button" className="pd-btn" disabled={busy} onClick={() => void remind([w.requestId])} style={{ padding: '5px 10px', minHeight: 32, marginRight: 6 }}>
                      {t('d.m5.remind')}
                    </button>
                  ) : null}
                  <a className="pd-btn" href={href('requests', w.requestId)} style={{ padding: '5px 10px', minHeight: 32 }}>
                    {t('d.inbox.review')}
                  </a>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="pd-k">
                  {t('d.m5.waitingEmpty')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Conditions, reviews and grant ends coming due, and calls to return, this week. */
export function DueList({ inbox }: { inbox: Inbox }) {
  const { t, lang } = useI18n();
  const rows = inbox.due ?? [];
  return (
    <section className="pd-card" aria-labelledby="m5-due">
      <h2 id="m5-due">
        {t('d.m5.dueWeek')} <span className="pd-k">{rows.length}</span>
      </h2>
      {rows.length ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map((d, k) => (
            <li key={k} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span className="pd-pill" style={{ background: d.on < inbox.today ? 'var(--signal-tint)' : 'var(--bg-alt)', color: d.on < inbox.today ? 'var(--signal)' : 'var(--text-muted)' }}>
                {fmtDate(d.on, lang)}
              </span>
              <PersonName id={d.employee.id} name={d.employee.name} />
              <span>{tr(t, { ...d.text, params: { ...d.text.params, ...(typeof d.text.params?.on === 'string' ? { on: fmtDate(d.text.params.on, lang) } : {}), ...(typeof d.text.params?.document === 'string' ? { document: t(`d.doc.${d.text.params.document}`) } : {}) } })}</span>
              {d.requestId ? (
                <a className="pd-btn dk-link" href={href('requests', d.requestId)}>
                  {t('d.inbox.review')}
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="pd-k">{t('d.m5.dueEmpty')}</p>
      )}
    </section>
  );
}

/** Calls and e-mails logged with "call back" still open. */
export function FollowUpList({ inbox }: { inbox: Inbox }) {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const rows = inbox.followUps ?? [];
  const names = new Map([...(inbox.items ?? []).map((i) => [i.employee.id, i.employee.name] as const), ...(inbox.due ?? []).map((d) => [d.employee.id, d.employee.name] as const)]);
  return (
    <section className="pd-card" aria-labelledby="m5-follow">
      <h2 id="m5-follow">
        {t('d.m5.followUps')} <span className="pd-k">{rows.length}</span>
      </h2>
      {rows.length ? (
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map((c) => (
            <li key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span className="pd-pill" style={{ background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                {c.followUp?.on ? fmtDate(c.followUp.on, lang) : t('d.m5.noDate')}
              </span>
              <PersonName id={c.employeeId} name={names.get(c.employeeId) ?? c.employeeId} />
              <span className="pd-k">
                {t(`d.m5.channel.${c.channel}`)} · {fmtDateTime(c.at, lang)}
              </span>
              <span>{c.summary}</span>
              {readOnly ? null : (
                <button type="button" className="pd-btn dk-small" style={{ marginLeft: 'auto' }} disabled={busy} onClick={() => void run('PUT /api/desk/contacts/:id', { params: { id: c.id }, body: { done: true } })}>
                  {t('d.b3.inbox.close')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="pd-k">{t('d.m5.followUpsEmpty')}</p>
      )}
      {error ? <p className="pd-error">{error}</p> : null}
    </section>
  );
}

/** Desk threads waiting on the desk (written by employees outside a request). The whole row opens the person page at the thread (U3). */
export function ThreadList({ inbox }: { inbox: Inbox }) {
  const { t, lang } = useI18n();
  const rows = inbox.threads ?? [];
  return (
    <section className="pd-card" aria-labelledby="m5-threads" style={{ padding: 0, overflow: 'hidden' }}>
      <h2 id="m5-threads" style={{ padding: '14px 16px 8px' }}>
        {t('d.m5.threads')} <span className="pd-k">{rows.length}</span>
      </h2>
      {rows.length === 0 ? <p className="pd-k" style={{ margin: '0 16px 14px' }}>{t('d.b3.inbox.noThreads')}</p> : null}
      <div className="dk-rowlinks">
        {rows.map((x) => (
          <a key={x.employee.id} className="dk-rowlink" href={href('people', x.employee.id, 'thread')} data-testid="thread-row">
            <b className="dk-nowrap">{x.employee.name}</b>
            <span className="pd-k dk-nowrap">{fmtDateTime(x.lastAt, lang)}</span>
            {x.unread ? <span className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent-dark)' }}>{t('d.inbox.unreadN', { n: x.unread })}</span> : null}
            <span className="dk-rowlink-text">“{x.excerpt}”</span>
            <span className="pd-btn pd-btn-s">{t('d.b3.inbox.open')}</span>
          </a>
        ))}
      </div>
    </section>
  );
}
