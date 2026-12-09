import { useState } from 'react';
import type { DocumentKind, InboxReason } from '@pareto/parking';
import type { DeskDecision, InboxItem } from '@pareto/parking/contract';
import { href, ScreenHead, Show, Stat, useI18n, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { fmtDate, fmtDateLong, fmtNum, fmtTime } from '../lib/format.js';

/** Reasons a request needs a person, grouped into the filter chips of the mockup. */
export const REASON_GROUP: Record<InboxReason, 'appeals' | 'proofs' | 'addresses' | 'quotas' | 'rounds'> = {
  appeal: 'appeals',
  proofToCheck: 'proofs',
  spotCheck: 'proofs',
  carpoolPartner: 'proofs',
  manualProcess: 'proofs',
  addressFailed: 'addresses',
  quota: 'quotas',
  tieAtCutOff: 'rounds',
};

export const REASON_LOOK: Record<InboxReason, [string, string]> = {
  appeal: ['#E8EDF4', 'var(--slate)'],
  proofToCheck: ['var(--signal-tint)', 'var(--signal)'],
  addressFailed: ['var(--signal-tint)', 'var(--signal)'],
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

const FILTERS = ['all', 'appeals', 'proofs', 'addresses', 'quotas', 'rounds'] as const;
type Filter = (typeof FILTERS)[number];

/** A1: today's numbers, and the requests that need a person, with why; decide one or many. */
export function Inbox() {
  const { t, l, lang } = useI18n();
  const res = useRoute('GET /api/desk/inbox', {});
  const readOnly = useReadOnly();
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<DeskDecision | null>(null);
  const [reason, setReason] = useState('');
  const [doc, setDoc] = useState<DocumentKind>('other');
  const [done, setDone] = useState<string | null>(null);
  const { run, busy, error } = useAction();

  return (
    <Show res={res}>
      {(inbox) => {
        const rows = inbox.items.filter((i) => filter === 'all' || i.reasons.some((r) => REASON_GROUP[r] === filter));
        const counts = Object.fromEntries(FILTERS.map((f) => [f, f === 'all' ? inbox.items.length : inbox.items.filter((i) => i.reasons.some((r) => REASON_GROUP[r] === f)).length]));
        const allPicked = rows.length > 0 && rows.every((r) => picked.has(r.requestId));
        const s = inbox.stats;
        const occPct = Math.round((s.occupancyToday.used / Math.max(1, s.occupancyToday.capacity)) * 100);
        const decide = async () => {
          if (!bulk) return;
          const ids = [...picked];
          const r = await run('POST /api/desk/decide', { body: { requestIds: ids, decision: bulk, ...(reason.trim() ? { reason: reason.trim() } : {}), ...(bulk === 'askDocument' ? { document: doc } : {}) } });
          if (r) {
            setDone(t('d.inbox.done', { n: r.updated.length, decision: t(`d.decision.${bulk}`) }) + (r.rejected.length ? ` ${t('d.inbox.rejected', { n: r.rejected.length })}` : ''));
            setPicked(new Set());
            setBulk(null);
            setReason('');
          }
        };
        return (
          <>
            <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
              <ScreenHead id="A1" title={t('d.inbox.title')} sub={`${fmtDateLong(inbox.today, lang)} · Lausanne HQ, Renens`} />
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
            <section className="pd-card" style={{ padding: 0, overflow: 'hidden' }} aria-labelledby="needs">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 8px' }}>
                <h2 id="needs">
                  {t('d.inbox.needs')} <span className="pd-k">{inbox.items.length}</span>
                </h2>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label={t('d.inbox.filter')}>
                  {FILTERS.filter((f) => f === 'all' || counts[f]).map((f) => (
                    <button key={f} type="button" className="dk-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                      {t(`d.filter.${f}`)} <span className="pd-k">{counts[f]}</span>
                    </button>
                  ))}
                </div>
              </div>
              {picked.size > 0 && !readOnly ? (
                <div className="dk-bulk" role="region" aria-label={t('d.inbox.bulk')}>
                  <b>{t('d.inbox.picked', { n: picked.size })}</b>
                  {(['grant', 'refuse', 'askDocument', 'waitlist'] as DeskDecision[]).map((d) => (
                    <button key={d} type="button" className={`pd-btn${bulk === d ? ' pri' : ''}`} onClick={() => setBulk(d)}>
                      {t(`d.decide.${d}`)}
                    </button>
                  ))}
                  {bulk ? (
                    <form
                      style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', flexBasis: '100%' }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void decide();
                      }}
                    >
                      {bulk === 'askDocument' ? <DocSelect value={doc} onChange={setDoc} /> : null}
                      <input className="dk-input" style={{ flex: '1 1 320px' }} aria-label={t('d.inbox.reason')} placeholder={t('d.inbox.reasonPh')} value={reason} onChange={(e) => setReason(e.target.value)} required={bulk === 'refuse'} />
                      <button type="submit" className="pd-btn pri" disabled={busy}>
                        {t('d.inbox.apply', { decision: t(`d.decision.${bulk}`), n: picked.size })}
                      </button>
                      <button type="button" className="pd-btn" onClick={() => setBulk(null)}>
                        {t('d.cancel')}
                      </button>
                    </form>
                  ) : null}
                </div>
              ) : null}
              {done ? (
                <p className="dk-note" role="status" style={{ margin: '0 16px 8px' }}>
                  {done}
                </p>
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
                      <th>{t('d.col.due')}</th>
                      <th>
                        <span className="dk-sr">{t('d.rounds.actions')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i: InboxItem) => (
                      <tr key={i.requestId}>
                        {readOnly ? null : (
                          <td>
                            <input
                              type="checkbox"
                              aria-label={t('d.inbox.pick', { name: i.employee.name })}
                              checked={picked.has(i.requestId)}
                              onChange={(e) => {
                                const next = new Set(picked);
                                if (e.target.checked) next.add(i.requestId);
                                else next.delete(i.requestId);
                                setPicked(next);
                              }}
                            />
                          </td>
                        )}
                        <td>
                          <div style={{ fontWeight: 600 }}>{i.employee.name}</div>
                          <div className="pd-k">{i.employee.department}</div>
                        </td>
                        <td>{l(i.offer.name)}</td>
                        <td>
                          <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {i.reasons.map((r) => (
                              <ReasonPill key={r} reason={r} />
                            ))}
                          </span>
                          <div className="pd-k" style={{ marginTop: 4 }}>
                            {i.why}
                          </div>
                        </td>
                        <td>{i.standing}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(i.dueOn, lang)}</td>
                        <td style={{ textAlign: 'right' }}>
                          <a className="pd-btn" href={href('requests', i.requestId)} style={{ padding: '5px 10px', minHeight: 32 }}>
                            {t('d.inbox.review')}
                          </a>
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="pd-k">
                          {t('d.inbox.empty')}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        );
      }}
    </Show>
  );
}

export const DOC_KINDS: DocumentKind[] = ['disabilityCard', 'ptReceipt', 'bikeInvoice', 'shiftSchedule', 'other'];

export function DocSelect({ value, onChange }: { value: DocumentKind; onChange(d: DocumentKind): void }) {
  const { t } = useI18n();
  return (
    <select className="pd-select" aria-label={t('d.inbox.doc')} value={value} onChange={(e) => onChange(e.target.value as DocumentKind)}>
      {DOC_KINDS.map((d) => (
        <option key={d} value={d}>
          {t(`d.doc.${d}`)}
        </option>
      ))}
    </select>
  );
}
