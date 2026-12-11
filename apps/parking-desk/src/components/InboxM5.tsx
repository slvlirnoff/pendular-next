/**
 * P4 (M5): the requests waiting on employees (with "remind all"), a person's name as a link, and
 * the "last contact" cell of each row. Dashboard (10 Dec): due dates, calls to return and desk
 * threads are rows of the dashboard's one list now (lib/todo.ts), so their own lists went.
 */
import { useState } from 'react';
import type { Inbox, LastContact } from '@pareto/parking/contract';
import { href, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useNames, useReadOnly, useRouteIf } from '../lib/data.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';
import { tr } from '../lib/task.js';

/** The signed-in desk user's id, to say "you" on the last contact. */
function useDeskUserId(): string | null {
  const me = useRoute('GET /api/me', {});
  return me.state === 'ok' && me.data.kind === 'desk' ? me.data.user.id : null;
}

/** Run 5 C-02: the address checks still open (they count in "Waiting on employee"). */
export function useOpenAsks(on = true) {
  const res = useRouteIf(on, 'GET /api/desk/address-asks', { query: { status: 'open' } });
  return res.state === 'ok' ? [...res.data].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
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
/** `bare` (dashboard): no heading, the To do / Waiting switch above already names it and counts it. */
export function WaitingList({ inbox, bare }: { inbox: Inbox; bare?: boolean }) {
  const { t, l, lang } = useI18n();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  const [saved, setSaved] = useState<string | null>(null);
  const rows = inbox.waiting ?? [];
  // Run 5 C-02: open address checks wait on the person too.
  const asks = useOpenAsks();
  const names = useNames();
  const remind = async (ids: string[]) => {
    const r = await run('POST /api/desk/remind', { body: { requestIds: ids } });
    if (r) setSaved([t('d.m5.reminded', { n: r.reminded.length }), ...(r.skipped.length ? [t('d.m5.skipped', { n: r.skipped.length })] : [])].join(' '));
  };
  return (
    <section className={bare ? undefined : 'pd-card'} aria-labelledby={bare ? undefined : 'm5-waiting'} style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 8px', flexWrap: 'wrap' }}>
        {bare ? <span /> : (
          <h2 id="m5-waiting">
            {t('d.m5.waiting')} <span className="pd-k">{rows.length}</span>
          </h2>
        )}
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
            {asks.map((a) => (
              <tr key={a.id} data-kind="addressAsk">
                <td>
                  <PersonName id={a.employeeId} name={names[a.employeeId] ?? a.employeeId} />
                </td>
                <td>{t('d.r3.wait.addressAsk')}</td>
                <td>{t('d.r3.wait.addressWhat', { date: fmtDate(a.dueOn, lang) })}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(a.createdAt.slice(0, 10), lang)}</td>
                <td className="pd-k">{a.remindedAt ? fmtDateTime(a.remindedAt, lang) : t('d.r3.wait.auto')}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <a className="pd-btn" href={href('people', a.employeeId)} style={{ padding: '5px 10px', minHeight: 32 }}>
                    {t('d.inbox.review')}
                  </a>
                </td>
              </tr>
            ))}
            {rows.length === 0 && asks.length === 0 ? (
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
