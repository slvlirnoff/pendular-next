/**
 * F7 (A17): trips and claims. Claims off the Paths price (the receipt beside the reference, why it
 * stopped, one-click refunds, ask, refuse, several at once), trips outside the policy to approve or
 * refuse, open damage reports (fleet desk), and every claim of the month for HR and finance.
 */
import { useState } from 'react';
import type { ClaimRowDesk, TripRowDesk } from '@pareto/parking/contract';
import { fmtChf, type ClaimStatus } from '@pareto/parking';
import { href, ScreenHead, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { tr } from '../../lib/task.js';
import { fmtDate } from '../../lib/format.js';
import { useCanWrite } from '../../lib/roles.js';
import { FileLink } from '../../components/FileLink.js';

const chf = (x: number) => fmtChf(x, { decimals: 2 });
const monthText = (m: string, lang: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { timeZone: 'UTC', month: 'long', year: 'numeric' });

type Tab = 'claims' | 'trips' | 'all';

/** `tab` from the hash (`#/travel/trips`): the dashboard's rows open the right tab. */
export function TripsClaims({ tab: first }: { tab?: string | undefined } = {}) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const [month, setMonth] = useState((demoNow ?? new Date().toISOString()).slice(0, 7));
  // N7: the sections are tabs with their counts (the tiles only repeated the section titles).
  const [tab, setTab] = useState<Tab>(first === 'trips' || first === 'all' ? first : 'claims');
  const res = useRoute('GET /api/travel/inbox', { query: { month } });
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + n, 15));
    setMonth(d.toISOString().slice(0, 7));
  };
  const x = res.state === 'ok' ? res.data : null;
  const count = (k: Tab) => (!x ? '' : k === 'claims' ? ` (${x.claimsOff.length})` : k === 'trips' ? ` (${x.tripsOutside.filter((r) => r.state === 'asksDesk' || r.state === 'reasonGiven').length})` : '');
  return (
    <>
      <Show res={res}>
        {(x) => (
          <ScreenHead
            id="A17"
            title={t('d.tc.title')}
            sub={[
              t('d.tc.sub', { month: monthText(x.month, lang), n: x.totals.claims, chf: chf(x.totals.chf) }),
              x.totals.autoApproved ? t('d.fx.tc.auto', { n: x.totals.autoApproved }) : '',
              x.payrollClosesOn ? t('d.tc.closes', { date: fmtDate(x.payrollClosesOn, lang) }) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        )}
      </Show>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}>
        <div className="pd-seg" role="tablist" aria-label={t('d.tc.title')}>
          {(['claims', 'trips', 'all'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>
              {t(`d.fx.tc.tab.${k}`)}
              {count(k)}
            </button>
          ))}
        </div>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }} role="group" aria-label={t('d.tc.month')}>
          <button type="button" className="pd-btn" onClick={() => shift(-1)} aria-label={t('d.tc.prev')}>
            ‹
          </button>
          <strong style={{ minWidth: 120, textAlign: 'center' }}>{monthText(month, lang)}</strong>
          <button type="button" className="pd-btn" onClick={() => shift(1)} aria-label={t('d.tc.next')}>
            ›
          </button>
        </span>
        <a className="pd-btn" href={href('payroll')} style={{ marginLeft: 'auto' }}>
          {t('d.tc.export')}
        </a>
      </div>
      {x && x.damage.length ? (
        <p className="pd-k" style={{ margin: '4px 0 0' }}>
          <a href={href('fleet-vehicles')}>{t('d.fx.tc.damage', { n: x.damage.length })}</a>
        </p>
      ) : null}
      {tab === 'all' ? (
        <AllClaims month={month} />
      ) : (
        <Show res={res}>{(x) => (tab === 'claims' ? <ClaimsOff rows={x.claimsOff} rule={tr(t, x.ruleText)} /> : <TripsOutside rows={x.tripsOutside} />)}</Show>
      )}
    </>
  );
}

function ClaimsOff({ rows, rule }: { rows: ClaimRowDesk[]; rule: string }) {
  const { t } = useI18n();
  const { client, refresh } = useApi();
  const canWrite = useCanWrite('travel');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bulk = async () => {
    setError(null);
    try {
      const r = await client.call('POST /api/travel/claims/bulk', { body: { ids: [...picked], action: 'refundReference' } });
      setNote(t('d.tc.bulkDone', { n: r.decided.length, skipped: r.skipped.length }));
      setPicked(new Set());
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <section aria-labelledby="tc-off" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 id="tc-off" style={{ margin: 0 }}>
          {t('d.tc.off')}
        </h2>
        <span className="pd-k">{rows.length ? t('d.tc.offRule', { rule, n: rows.length }) : rule}</span>
        {rows.length > 1 && canWrite ? (
          <button type="button" className="pd-btn" style={{ marginLeft: 'auto' }} disabled={!picked.size} onClick={() => void bulk()}>
            {t('d.tc.bulk', { n: picked.size })}
          </button>
        ) : null}
      </div>
      {note ? (
        <div className="pd-banner" role="status" style={{ marginTop: 8 }}>
          {note}
        </div>
      ) : null}
      {error ? (
        <p className="pd-error" role="alert">
          {error}
        </p>
      ) : null}
      {!rows.length ? <p className="pd-k">{t('d.tc.offNone')}</p> : null}
      {rows.map((r) => (
        <ClaimCard
          key={r.claim.id}
          r={r}
          picked={picked.has(r.claim.id)}
          onPick={(on) => {
            const s = new Set(picked);
            if (on) s.add(r.claim.id);
            else s.delete(r.claim.id);
            setPicked(s);
          }}
          canWrite={canWrite}
        />
      ))}
    </section>
  );
}

function ClaimCard({ r, picked, onPick, canWrite }: { r: ClaimRowDesk; picked: boolean; onPick(on: boolean): void; canWrite: boolean }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const [mode, setMode] = useState<null | 'ask' | 'refuse' | 'amount'>(null);
  const [text, setText] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = r.claim;
  const ref = c.reference;
  const decide = async (body: { action: 'refundReference' | 'refundClaimed' | 'refundAmount' | 'refuse' | 'ask'; chf?: number; note?: string }) => {
    setError(null);
    setBusy(true);
    try {
      await client.call('POST /api/travel/claims/:id/decide', { params: { id: c.id }, body });
      setMode(null);
      setText('');
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const basis = ref ? tr(t, ref.basisText) : '';
  return (
    <article className="pd-card" style={{ marginTop: 10 }} data-testid="claim-off" aria-label={`${r.who.name} ${c.description}`}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        {canWrite ? <input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={t('d.tc.pick', { name: r.who.name })} /> : null}
        <a href={href('people', r.who.id)}>
          <b>{r.who.name}</b>
        </a>
        <span className="pd-k">{r.who.department}</span>
        <span>
          · {fmtDate(c.date, lang)} · {r.title}
        </span>
        {c.questions?.length ? (
          <span className="pd-pill" style={{ background: c.questions.at(-1)!.answer ? 'var(--signal-tint)' : 'var(--accent-tint)' }}>
            {t(c.questions.at(-1)!.answer ? 'd.fx.tc.answered' : 'd.tc.asked')}
          </span>
        ) : null}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginTop: 10 }}>
        <div>
          <div className="pd-k">{t('d.tc.receipt')}</div>
          {r.receiptUrl ? (
            <FileLink url={r.receiptUrl}>{t('d.tc.openReceipt')}</FileLink>
          ) : (
            <span className="pd-k">{t('d.tc.noReceipt')}</span>
          )}
          {c.receiptClass ? <div className="pd-k">{t('d.tc.classOnTicket', { cls: c.receiptClass })}</div> : null}
        </div>
        <div>
          <div className="pd-k">{t('d.tc.claimed')}</div>
          <b>{t('d.tc.paid', { chf: chf(c.claimedChf) })}</b>
          {c.kind === 'kmAllowance' && c.km && r.refundReferenceChf === undefined ? <div className="pd-k">{t('d.tc.kmTyped', { km: c.km })}</div> : null}
          {c.note ? <div className="pd-k">“{c.note}”</div> : null}
        </div>
        <div>
          <div className="pd-k">{t('d.tc.reference')}</div>
          {r.refundReferenceChf !== undefined ? (
            <b>{c.kind === 'kmAllowance' ? t('d.tc.refKm', { chf: chf(r.refundReferenceChf), km: c.km ?? '' }) : t('d.tc.refPaths', { chf: chf(r.refundReferenceChf), basis })}</b>
          ) : (
            <span className="pd-k">{t('d.tc.noRef')}</span>
          )}
          {ref && ref.coveredChf > 0 ? <div className="pd-k">{t('d.tc.passCovers', { chf: chf(ref.coveredChf) })}</div> : null}
        </div>
        <div>
          <div className="pd-k">{t('d.tc.why')}</div>
          {r.why.map((w, i) => (
            <div key={i} style={{ color: 'var(--signal)' }}>
              {tr(t, w)}
            </div>
          ))}
        </div>
      </div>
      {c.questions?.length ? (
        <ul className="pd-k" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {c.questions.map((q, i) => (
            <li key={i}>
              {fmtDate(q.at.slice(0, 10), lang)}: {q.note}
              {q.answer ? (
                <div style={{ color: 'var(--text)' }}>
                  {t('d.fx.tc.answer', { date: fmtDate(q.answer.at.slice(0, 10), lang) })} “{q.answer.text}”
                  {q.answer.receipt && i === c.questions!.length - 1 && r.answerReceiptUrl ? (
                    <>
                      {' · '}
                      <FileLink url={r.answerReceiptUrl}>{t('d.fx.tc.newReceipt')}</FileLink>
                    </>
                  ) : q.answer.receipt ? (
                    ` · ${t('d.fx.tc.newReceipt')}`
                  ) : null}
                </div>
              ) : (
                <div>{t('d.fx.tc.noAnswer')}</div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {r.refundReferenceChf !== undefined ? (
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void decide({ action: 'refundReference' })}>
              {t('d.tc.refundRef', { chf: chf(Math.min(r.refundReferenceChf, c.claimedChf)) })}
            </button>
          ) : null}
          <button type="button" className="pd-btn" disabled={busy} onClick={() => void decide({ action: 'refundClaimed' })}>
            {t('d.tc.refundClaimed')}
          </button>
          <button type="button" className="pd-btn" disabled={busy} onClick={() => setMode(mode === 'amount' ? null : 'amount')}>
            {t('d.tc.refundAmount')}
          </button>
          <button type="button" className="pd-btn" disabled={busy} onClick={() => setMode(mode === 'ask' ? null : 'ask')}>
            {t('d.tc.ask')}
          </button>
          <button type="button" className="pd-btn" disabled={busy} onClick={() => setMode(mode === 'refuse' ? null : 'refuse')}>
            {t('d.tc.refuse')}
          </button>
        </div>
      ) : null}
      {/* Cyprien 10 Dec: the follow-up fields look like the desk's other forms (label above, field, buttons right). */}
      {mode === 'amount' ? (
        <div className="dk-followup">
          <label className="dk-field" style={{ maxWidth: 220 }}>
            <span className="pd-k">{t('d.tc.amount')}</span>
            <input className="dk-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <span className="dk-followup-btns">
            <button type="button" className="pd-btn" onClick={() => setMode(null)}>
              {t('d.fl.close')}
            </button>
            <button type="button" className="pd-btn pri" disabled={busy || !(Number(amount.replace(',', '.')) >= 0) || !amount} onClick={() => void decide({ action: 'refundAmount', chf: Number(amount.replace(',', '.')) })}>
              {t('d.tc.refundThis')}
            </button>
          </span>
        </div>
      ) : null}
      {mode === 'ask' || mode === 'refuse' ? (
        <div className="dk-followup">
          <label className="dk-field" style={{ flex: 1 }}>
            <span className="pd-k">{t(mode === 'ask' ? 'd.tc.askPh' : 'd.tc.refusePh')}</span>
            <textarea className="dk-input" value={text} onChange={(e) => setText(e.target.value)} rows={2} />
          </label>
          <span className="dk-followup-btns">
            <button type="button" className="pd-btn" onClick={() => setMode(null)}>
              {t('d.fl.close')}
            </button>
            <button type="button" className="pd-btn pri" disabled={busy || !text.trim()} onClick={() => void decide({ action: mode, note: text.trim() })}>
              {t(mode === 'ask' ? 'd.tc.sendQuestion' : 'd.tc.refuseSend')}
            </button>
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="pd-error" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}

function TripsOutside({ rows }: { rows: TripRowDesk[] }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const canWrite = useCanWrite('travel');
  const [refusing, setRefusing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // N7: trips with a reason given are approved together; each still has its own Refuse.
  const given = rows.filter((r) => r.state === 'reasonGiven');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Only trips still waiting count: one refused on its own, or decided elsewhere, drops out.
  const live = given.filter((r) => picked.has(r.trip.id)).map((r) => r.trip.id);
  const decide = async (id: string, action: 'approve' | 'refuse', note?: string) => {
    setError(null);
    setDone(null);
    try {
      await client.call('POST /api/travel/trips/:id/decide', { params: { id }, body: { action, ...(note ? { note } : {}) } });
      setRefusing(null);
      setText('');
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const approvePicked = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let n = 0;
    for (const id of live) {
      try {
        await client.call('POST /api/travel/trips/:id/decide', { params: { id }, body: { action: 'approve' } });
        n++;
      } catch (e) {
        setError(errorText(e));
      }
    }
    setPicked(new Set());
    setBusy(false);
    setDone(t('d.fx.tc.approvedN', { n }));
    refresh();
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const q = new Set(p);
      if (q.has(id)) q.delete(id);
      else q.add(id);
      return q;
    });
  return (
    <section className="pd-card" aria-labelledby="tc-trips" style={{ marginTop: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <h2 id="tc-trips" style={{ margin: 0 }}>
          {t('d.tc.trips')}
        </h2>
        {canWrite && given.length ? (
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            <button type="button" className="pd-btn" disabled={busy} onClick={() => setPicked(live.length === given.length ? new Set() : new Set(given.map((r) => r.trip.id)))}>
              {live.length === given.length ? t('d.fx.tc.pickNone') : t('d.fx.tc.pickGiven', { n: given.length })}
            </button>
            <button type="button" className="pd-btn pri" disabled={busy || !live.length} onClick={() => void approvePicked()}>
              {t('d.fx.tc.approvePicked', { n: live.length })}
            </button>
          </span>
        ) : null}
      </div>
      {done ? (
        <p role="status" className="pd-k">
          {done}
        </p>
      ) : null}
      {!rows.length ? <p className="pd-k">{t('d.tc.tripsNone')}</p> : null}
      {rows.length ? (
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.tc.colWho')}</th>
              <th>{t('d.tc.colWhy')}</th>
              <th>{t('d.tc.colState')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.trip.id} data-testid="trip-outside">
                <td>
                  {canWrite && r.state === 'reasonGiven' ? (
                    <input type="checkbox" style={{ marginRight: 6 }} checked={picked.has(r.trip.id)} onChange={() => toggle(r.trip.id)} aria-label={t('d.fx.tc.pickOne', { name: r.who.name })} />
                  ) : null}
                  <a href={href('people', r.who.id)}>
                    <b>{r.who.name}</b>
                  </a>
                  <div>{t('d.tc.tripTitle', { what: t(`d.tc.what.${r.trip.chosen?.mode === 'fleetCar' && r.trip.chosen.optionId.endsWith('van') ? 'van' : (r.trip.chosen?.mode ?? 'pt')}`), to: r.trip.to.label, date: fmtDate(r.trip.date, lang) })}</div>
                </td>
                <td>
                  {tr(t, r.why)}
                  {/* F10 (V5): a reason picked from the list shows its words; a note is quoted. */}
                  {r.reason ? (
                    <div className="pd-k">
                      {t('d.tc.reasonKind', { kind: t(`travel.reason.${r.reason.kind}`) })}
                      {r.reason.note ? ` “${r.reason.note}”` : ''}
                    </div>
                  ) : null}
                </td>
                <td>
                  <span className="pd-pill" style={{ background: r.state === 'asksDesk' ? 'var(--signal-tint)' : 'var(--accent-tint)' }}>
                    {t(`d.tc.state.${r.state}`)}
                  </span>
                  {r.trip.approvalDecision?.note ? <div className="pd-k">{r.trip.approvalDecision.note}</div> : null}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {canWrite && (r.state === 'asksDesk' || r.state === 'reasonGiven') ? (
                    refusing === r.trip.id ? (
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <input className="dk-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('d.tc.refusePh')} aria-label={t('d.tc.refuse')} />
                        <button type="button" className="pd-btn pri" disabled={!text.trim()} onClick={() => void decide(r.trip.id, 'refuse', text.trim())}>
                          {t('d.tc.refuseSend')}
                        </button>
                      </span>
                    ) : (
                      <>
                        {r.state === 'asksDesk' ? (
                          <>
                            <button type="button" className="pd-btn pri" onClick={() => void decide(r.trip.id, 'approve')}>
                              {t('d.tc.approve')}
                            </button>{' '}
                          </>
                        ) : null}
                        <button type="button" className="pd-btn" onClick={() => setRefusing(r.trip.id)}>
                          {t('d.tc.refuse')}
                        </button>
                      </>
                    )
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {error ? (
        <p className="pd-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

const STATUSES: ClaimStatus[] = ['sent', 'approved', 'paid', 'refused'];

/** Every claim of the month (trip month or payroll month), for HR and finance. */
function AllClaims({ month }: { month: string }) {
  const { t, lang } = useI18n();
  const [status, setStatus] = useState<ClaimStatus | ''>('');
  const res = useRoute('GET /api/travel/claims', { query: { month, ...(status ? { status } : {}) } });
  const [shown, setShown] = useState(100);
  return (
    <section className="pd-card" style={{ marginTop: 10 }}>
      <div className="pd-seg" role="group" aria-label={t('d.tc.colState')}>
        <button type="button" aria-pressed={status === ''} onClick={() => setStatus('')}>
          {t('d.tc.allStatuses')}
        </button>
        {STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
            {t(`d.tc.status.${s}`)}
          </button>
        ))}
      </div>
      <Show res={res}>
        {(l) => (
          <>
            <p className="pd-k">{t('d.tc.allLine', { n: l.claims.length, chf: chf(l.totals.chf) })}</p>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('d.tc.colDate')}</th>
                  <th>{t('d.tc.colWho')}</th>
                  <th>{t('d.tc.colWhat')}</th>
                  <th className="num">{t('d.tc.claimed')}</th>
                  <th className="num">{t('d.tc.colRefund')}</th>
                  <th>{t('d.tc.colState')}</th>
                  <th>{t('d.tc.colPayroll')}</th>
                </tr>
              </thead>
              <tbody>
                {l.claims.slice(0, shown).map((c) => (
                  <tr key={c.id} data-testid="claim-all">
                    <td>{fmtDate(c.date, lang)}</td>
                    <td>
                      <a href={href('people', c.who.id)}>{c.who.name}</a>
                      <div className="pd-k">{c.costCentre}</div>
                    </td>
                    <td>{c.description}</td>
                    <td className="num">{chf(c.claimedChf)}</td>
                    <td className="num">{c.approvedChf !== undefined ? chf(c.approvedChf) : '–'}</td>
                    <td>
                      {t(`d.tc.status.${c.status}`)}
                      {c.autoApproved && c.status !== 'sent' ? <span className="pd-k"> · {t('d.tc.auto')}</span> : null}
                      {c.coveredByPass ? <span className="pd-k"> · {t('d.tc.covered')}</span> : null}
                    </td>
                    <td>{c.payrollMonth ? monthText(c.payrollMonth, lang) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {l.claims.length > shown ? (
              <button type="button" className="pd-btn" onClick={() => setShown(shown + 200)}>
                {t('d.tc.more', { n: l.claims.length - shown })}
              </button>
            ) : null}
          </>
        )}
      </Show>
    </section>
  );
}
