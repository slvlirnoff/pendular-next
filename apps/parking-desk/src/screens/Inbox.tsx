import { useState } from 'react';
import type { DeskAction, DocumentKind, InboxGroup, InboxReason, TextRef } from '@pareto/parking';
import type { InboxItem } from '@pareto/parking/contract';
import { cutAtWord, formatChf, href, ScreenHead, Show, Stat, UnreadBadge, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly } from '../lib/data.js';
import { ReadOnlyNote } from '../components/ReadOnlyBanner.js';
import { AddressChanges } from '../components/AddressChanges.js';
import { FleetInboxCard } from '../components/FleetInboxCard.js';
import { askedLine, bulkActions, dueState, needsReason, tr } from '../lib/task.js';
import { refusalText } from '../lib/words.js';
import { fmtDate, fmtDateLong, fmtNum, fmtTime } from '../lib/format.js';
import { DueList, FollowUpList, InboxTiles, LastContactCell, ThreadList, WaitingList, type InboxView } from '../components/InboxM5.js';

export const REASON_LOOK: Record<InboxReason, [string, string]> = {
  appeal: ['#E8EDF4', 'var(--slate)'],
  proofToCheck: ['var(--signal-tint)', 'var(--signal)'],
  addressFailed: ['var(--signal-tint)', 'var(--signal)'],
  addressChange: ['var(--signal-tint)', 'var(--signal)'],
  carpoolPartner: ['var(--accent-tint)', 'var(--accent-dark)'],
  spotCheck: ['var(--bg-alt)', 'var(--text-muted)'],
  quota: ['#E8EDF4', 'var(--slate)'],
  manualProcess: ['var(--bg-alt)', 'var(--text-muted)'],
  tieAtCutOff: ['var(--accent-tint)', 'var(--accent-dark)'],
};

export function ReasonPill({ reason }: { reason: InboxReason }) {
  const { t } = useI18n();
  const [bg, fg] = REASON_LOOK[reason];
  return (
    <span className="pd-pill" style={{ background: bg, color: fg }}>
      {t(`d.reason.${reason}`)}
    </span>
  );
}

const GROUPS: InboxGroup[] = ['toDecide', 'proofs', 'spotCheck', 'appeals', 'carpoolPartner', 'address', 'quota'];
/** T18 adds two chips of its own: messages to read or answer, and requests waiting on the employee. */
type Filter = 'all' | InboxGroup | 'messages' | 'waiting';
const isMessage = (i: InboxItem) => (i.unread ?? 0) > 0 || i.waitingOn === 'desk';
const matches = (i: InboxItem, f: Filter) => f === 'all' || (f === 'messages' ? isMessage(i) : f === 'waiting' ? i.waitingOn === 'employee' : i.groups.includes(f));

/** A1: today's numbers, and the requests that need a person, with what was asked and why; decide one or many. */
export function Inbox() {
  const { t, l, lang } = useI18n();
  const res = useRoute('GET /api/desk/inbox', {});
  const company = useCompany();
  const readOnly = useReadOnly();
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<InboxView>('needs');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<DeskAction | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string[] | null>(null);
  const { run, busy, error } = useAction();
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;

  return (
    <Show res={res}>
      {(inbox) => {
        const rows = inbox.items.filter((i) => matches(i, filter));
        const nMessages = inbox.items.filter(isMessage).length;
        const nWaiting = inbox.items.filter((i) => i.waitingOn === 'employee').length;
        const live = new Set(inbox.items.map((i) => i.requestId));
        const pickedItems = inbox.items.filter((i) => picked.has(i.requestId));
        const actions = bulkActions(pickedItems);
        const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.requestId));
        const s = inbox.stats;
        const occPct = Math.round((s.occupancyToday.used / Math.max(1, s.occupancyToday.capacity)) * 100);
        const nameOf = (id: string) => inbox.items.find((i) => i.requestId === id)?.employee.name ?? id;
        const decide = async () => {
          if (!bulk) return;
          const r = await run('POST /api/desk/decide', { body: { requestIds: pickedItems.map((i) => i.requestId), decision: bulk, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
          if (r) {
            setDone([
              t('d.inbox.saved', { n: r.updated.length, action: t(`d.act.${bulk}`) }),
              ...r.rejected.map((x) => t('d.inbox.couldNot', { name: nameOf(x.requestId), why: refusalText(x.why, t) })),
            ]);
            setPicked(new Set());
            setBulk(null);
            setReason('');
          }
        };
        return (
          <>
            <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
              <ScreenHead id="A1" title={t('d.inbox.title')} sub={`${fmtDateLong(inbox.today, lang)}${company ? ` · ${company.sites.map((s) => s.name).join(', ')}` : ''}`} />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <a className="pd-btn" href={href('occupancy')}>
                  {t('d.inbox.gate')}
                </a>
                {s.nextRound ? (
                  <a className="pd-btn pri" href={href('rounds', s.nextRound.roundId)}>
                    {t('d.inbox.openRound', { time: fmtTime(s.nextRound.runsAt, lang) })}
                  </a>
                ) : null}
              </div>
            </header>
            <div className="pd-stats">
              <Stat label={t('d.inbox.occupancy')} value={`${occPct}%`} sub={t('d.inbox.occSub', { used: s.occupancyToday.used, cap: s.occupancyToday.capacity, n: s.occupancyToday.releasedRebooked })} />
              <Stat
                label={t('d.inbox.open')}
                value={fmtNum(s.openRequests.total, lang)}
                sub={
                  <>
                    <span style={{ color: 'var(--signal)', fontWeight: 600 }}>{t('d.inbox.needCheck', { n: s.openRequests.needCheck })}</span> · {t('d.inbox.waiting', { n: s.openRequests.waitingForRound })}
                  </>
                }
              />
              {s.nextRound ? (
                <Stat label={`${t('d.inbox.next')}: ${l(s.nextRound.name)}`} value={t('d.inbox.forN', { a: s.nextRound.requests, b: s.nextRound.spaces })} sub={t('d.inbox.runsAt', { time: fmtTime(s.nextRound.runsAt, lang) })} />
              ) : null}
              {s.yearly ? (
                <a href={href('rounds', s.yearly.roundId)} style={{ textDecoration: 'none', color: 'inherit' }}>
                  <Stat label={l(s.yearly.name)} value={t('d.inbox.grantedN', { n: s.yearly.granted })} sub={t('d.inbox.yearlySub', { w: s.yearly.waitlisted, a: s.yearly.appealsOpen })} />
                </a>
              ) : null}
            </div>
            <FleetInboxCard />
            <InboxTiles inbox={inbox} view={view} onView={setView} />
            {view === 'waiting' ? <WaitingList inbox={inbox} /> : null}
            {view === 'due' ? <DueList inbox={inbox} /> : null}
            {view === 'followUps' ? <FollowUpList inbox={inbox} /> : null}
            {view === 'needs' ? <ThreadList inbox={inbox} /> : null}
            {view === 'needs' ? <AddressChanges /> : null}
            {view === 'needs' ? (
            <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }} aria-labelledby="needs">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 8px' }}>
                <h2 id="needs">
                  {t('d.inbox.needs')} <span className="pd-k">{inbox.items.length}</span>
                </h2>
                <ReadOnlyNote />
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label={t('d.inbox.filter')}>
                  <button type="button" className="dk-chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                    {t('d.filter.all')} <span className="pd-k">{inbox.items.length}</span>
                  </button>
                  {GROUPS.filter((g) => inbox.groups[g]).map((g) => (
                    <button key={g} type="button" className="dk-chip" aria-pressed={filter === g} onClick={() => setFilter(g)}>
                      {t(`d.group.${g}`)} <span className="pd-k">{inbox.groups[g]}</span>
                    </button>
                  ))}
                  {nMessages ? (
                    <button type="button" className="dk-chip" aria-pressed={filter === 'messages'} onClick={() => setFilter('messages')}>
                      {t('d.inbox.filterMessages')} <span className="pd-k">{nMessages}</span>
                    </button>
                  ) : null}
                  {nWaiting ? (
                    <button type="button" className="dk-chip" aria-pressed={filter === 'waiting'} onClick={() => setFilter('waiting')}>
                      {t('d.inbox.filterWaiting')} <span className="pd-k">{nWaiting}</span>
                    </button>
                  ) : null}
                </div>
              </div>
              {pickedItems.length > 0 && !readOnly ? (
                <div className="dk-bulk" role="region" aria-label={t('d.inbox.bulk')}>
                  <b>{t('d.inbox.picked', { n: pickedItems.length })}</b>
                  {actions.length ? (
                    actions.map((a) => (
                      <button key={a} type="button" className={`pd-btn${bulk === a ? ' pri' : ''}`} aria-pressed={bulk === a} onClick={() => setBulk(a)}>
                        {t(`d.act.${a}`)}
                      </button>
                    ))
                  ) : (
                    <span className="pd-k">{t('d.inbox.noShared')}</span>
                  )}
                  {bulk ? (
                    <form
                      style={{ display: 'flex', flexDirection: 'column', gap: 8, flexBasis: '100%' }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void decide();
                      }}
                    >
                      <b>{t('d.inbox.confirm', { action: t(`d.act.${bulk}`), n: pickedItems.length })}</b>
                      <span>{pickedItems.map((i) => i.employee.name).join(', ')}</span>
                      {needsReason(bulk) ? (
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <span className="pd-k">{t('d.bulk.reasonLabel', { n: pickedItems.length })}</span>
                          <textarea className="dk-input" rows={2} placeholder={t('d.bulk.reasonPh', { action: t(`d.act.${bulk}`) })} value={reason} onChange={(e) => setReason(e.target.value)} required />
                        </label>
                      ) : null}
                      {needsReason(bulk) && reason.trim() ? (
                        <span className="dk-note" style={{ margin: 0 }}>
                          {t('d.bulk.eachReads', { names: pickedItems.map((i) => i.employee.name).join(', ') })} <q>{reason.trim()}</q>
                        </span>
                      ) : needsReason(bulk) ? (
                        <span className="pd-k">{t('d.bulk.reasonFirst')}</span>
                      ) : null}
                      <span style={{ display: 'flex', gap: 8 }}>
                        <button type="submit" className="pd-btn pri" disabled={busy || (needsReason(bulk) && !reason.trim())}>
                          {t('d.inbox.confirmGo')}
                        </button>
                        <button type="button" className="pd-btn" onClick={() => setBulk(null)}>
                          {t('d.cancel')}
                        </button>
                      </span>
                    </form>
                  ) : null}
                </div>
              ) : null}
              {done ? (
                <div className="dk-note" role="status" style={{ margin: '0 16px 8px' }}>
                  {done.map((x, k) => (
                    <div key={k}>{x}</div>
                  ))}
                </div>
              ) : null}
              {error ? <p className="pd-error" style={{ margin: '0 16px 8px' }}>{error}</p> : null}
              <div style={{ overflowX: 'auto' }}>
                <table className="pd-table">
                  <thead>
                    <tr>
                      {readOnly ? null : (
                        <th style={{ width: 32 }}>
                          <input
                            type="checkbox"
                            aria-label={t('d.inbox.pickAll')}
                            checked={allPicked}
                            onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((r) => r.requestId)) : new Set())}
                          />
                        </th>
                      )}
                      <th>{t('d.col.employee')}</th>
                      <th>{t('d.col.request')}</th>
                      <th>{t('d.col.why')}</th>
                      <th>{t('d.col.standing')}</th>
                      <th>{t('d.m5.col.lastContact')}</th>
                      <th>{t('d.col.due')}</th>
                      <th>
                        <span className="dk-sr">{t('d.rounds.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i: InboxItem) => {
                      const due = dueState(i.dueOn, inbox.today);
                      return (
                        <tr key={i.requestId}>
                          {readOnly ? null : (
                            <td>
                              <input
                                type="checkbox"
                                aria-label={t('d.inbox.pick', { name: i.employee.name })}
                                checked={picked.has(i.requestId)}
                                onChange={(e) => {
                                  const next = new Set([...picked].filter((x) => live.has(x)));
                                  if (e.target.checked) next.add(i.requestId);
                                  else next.delete(i.requestId);
                                  setPicked(next);
                                  setBulk(null);
                                }}
                              />
                            </td>
                          )}
                          <td>
                            <div style={{ fontWeight: 600, display: 'flex', gap: 6, alignItems: 'center' }}>
                              <a href={href('people', i.employee.id)} style={{ color: 'inherit' }}>
                                {i.employee.name}
                              </a>{' '}
                              <UnreadBadge n={i.unread} label={t('d.inbox.unreadN', { n: i.unread ?? 0 })} />
                            </div>
                            <div className="pd-k">{i.employee.department}</div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{l(i.offer.name)}</div>
                            <div className="pd-k">{askedLine(i.asked, t, lang, cpName, (n) => formatChf(n, lang)).split(' · ').slice(1).join(' · ')}</div>
                          </td>
                          <td>
                            <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {i.reasons.map((r) => (
                                <ReasonPill key={r} reason={r} />
                              ))}
                              {i.reasons.length === 0 ? <span className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent-dark)' }}>{t('d.msg.newFromEmployee')}</span> : null}
                            </span>
                            <WhyText text={i.whyText} />
                          </td>
                          <td>{tr(t, i.standingText)}</td>
                          <td>
                            <LastContactCell c={i.lastContact} today={inbox.today} />
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {fmtDate(i.dueOn, lang)}
                            {i.waitingOn === 'employee' ? (
                              <span className="pd-pill" style={{ marginLeft: 6, background: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                                {t('d.inbox.waitingEmployee')}
                              </span>
                            ) : due ? (
                              <span className="pd-pill" style={{ marginLeft: 6, background: 'var(--signal-tint)', color: 'var(--signal)' }}>
                                {t(due === 'late' ? 'd.inbox.late' : 'd.inbox.dueSoon')}
                              </span>
                            ) : null}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <a className="pd-btn" href={href('requests', i.requestId)} style={{ padding: '5px 10px', minHeight: 32 }}>
                              {t('d.inbox.review')}
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="pd-k">
                          {t('d.inbox.empty')}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
            ) : null}
          </>
        );
      }}
    </Show>
  );
}

export const DOC_KINDS: DocumentKind[] = ['disabilityCard', 'ptReceipt', 'bikeInvoice', 'shiftSchedule', 'other'];

export function DocSelect({ value, onChange, disabled }: { value: DocumentKind; onChange(d: DocumentKind): void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <select className="pd-select" aria-label={t('d.inbox.doc')} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as DocumentKind)}>
      {DOC_KINDS.map((d) => (
        <option key={d} value={d}>
          {t(`d.doc.${d}`)}
        </option>
      ))}
    </select>
  );
}

/** Why a request is here; a long appeal text is cut at a word, with "more" to read it all (R6). */
function WhyText({ text }: { text: TextRef }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const excerpt = typeof text.params?.excerpt === 'string' ? text.params.excerpt : '';
  const short = cutAtWord(excerpt, 110);
  const shown = short.cut && !open ? { ...text, params: { ...text.params, excerpt: short.text } } : text;
  return (
    <div className="pd-k" style={{ marginTop: 4 }}>
      {tr(t, shown)}
      {short.cut ? (
        <>
          {' '}
          <button type="button" className="pd-btn dk-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t(open ? 'd.less' : 'd.more')}
          </button>
        </>
      ) : null}
    </div>
  );
}
