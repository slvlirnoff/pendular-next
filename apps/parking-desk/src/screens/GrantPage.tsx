/**
 * Grant page (Cyprien 10 Dec 2026, G2-G3): one grant with its terms, payments, releases, origin,
 * changes, the grants before and after it, the crew, and the desk note. Actions in one row:
 * End early and Edit terms first (the review date is under Edit terms), then Move, Change vehicle,
 * Suspend / Resume, Document received. Each opens the same check-then-confirm form as the person page.
 */
import { useState } from 'react';
import { AuditTrail } from '../components/AuditTrail.js';
import { grantText, type GrantActionKind } from '@pareto/parking';
import type { GrantPage } from '@pareto/parking/contract';
import { formatChf, href, Money, ScreenHead, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { ActionForm, shownActions, useRoleActions } from '../components/GrantActions.js';
import { useCompany, useDeskNames } from '../lib/data.js';
import { DeskNote } from '../components/DeskNote.js';
import { fmtDate } from '../lib/format.js';
import { fmtMonth } from '../lib/person.js';
import { GrantStatePill } from './Grants.js';

export function GrantPageScreen({ id }: { id: string }) {
  const res = useRoute('GET /api/grants/:id', { params: { id } });
  return <Show res={res}>{(d) => <GrantView d={d} />}</Show>;
}

function GrantView({ d }: { d: GrantPage }) {
  const { t, l, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const g = d.grant;
  const firstName = d.employee.name.split(' ')[0] ?? d.employee.name;
  const [open, setOpen] = useState<GrantActionKind | null>(null);
  const end = g.endedOn ?? g.to;
  const unit = d.priceUnit && d.priceUnit !== 'free' ? t(`d.gr.unit.${d.priceUnit}`) : undefined;
  const sub = [d.employee.name, d.carPark, d.plate, `${fmtDate(g.from, lang)} – ${fmtDate(end, lang)}`, t('d.gr.page.id', { id: g.id })].filter(Boolean).join(' · ');
  const company = useCompany();
  const deskNames = useDeskNames();
  const actions = useRoleActions(shownActions(d.actions, company, g));
  const year = today.slice(0, 4);
  // Only the money columns this grant has (a permit pays no subsidy, a subsidy has no fee).
  const cols = { fee: d.payments.some((p) => p.feeChf), credit: d.payments.some((p) => p.creditChf), paid: d.payments.some((p) => p.subsidyChf) };

  return (
    <>
      <ScreenHead id="A14b" title={<>{l(d.offer.name)} <GrantStatePill state={d.state} /></>} sub={sub} actions={<a href={href('grants')}>{t('d.gr.title')}</a>} />
      {actions.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="grant-actions">
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {actions.map((a) => (
              <button key={a} type="button" className={`pd-btn${open === a ? ' pri' : ''}`} aria-expanded={open === a} onClick={() => setOpen(open === a ? null : a)}>
                {t(`d.p3.act.${a}`)}
              </button>
            ))}
          </span>
          {open ? <ActionForm key={open} g={g} action={open} today={today} firstName={firstName} onDone={() => setOpen(null)} /> : null}
        </div>
      ) : null}

      <div className="dk-task-split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <section className="pd-card" data-testid="grant-terms">
            <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.terms')}</h2>
            <dl className="dk-dl" style={{ margin: 0 }}>
              <dt className="pd-k">{t('d.gr.col.person')}</dt>
              <dd style={{ margin: 0 }}>
                <a href={href('people', d.employee.id)}>{d.employee.name}</a>
                {d.employee.department ? <span className="pd-k"> · {d.employee.department}</span> : null}
              </dd>
              {d.carPark ? (
                <>
                  <dt className="pd-k">{t('d.gr.col.carPark')}</dt>
                  <dd style={{ margin: 0 }}>{d.carPark}</dd>
                </>
              ) : null}
              {d.plate ? (
                <>
                  <dt className="pd-k">{t('d.gr.col.plate')}</dt>
                  <dd style={{ margin: 0 }}>{d.plate}</dd>
                </>
              ) : null}
              <dt className="pd-k">{t('d.gr.page.from')}</dt>
              <dd style={{ margin: 0 }}>{fmtDate(g.from, lang, 1)}</dd>
              <dt className="pd-k">{g.endedOn ? t('d.gr.page.ended') : t('d.gr.page.until')}</dt>
              <dd style={{ margin: 0 }}>
                {fmtDate(end, lang, 1)}
                {g.endReason ? <span className="pd-k"> · {t(`d.gr.end.${g.endReason}`)}</span> : null}
              </dd>
              {g.priceChf !== undefined ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.price')}</dt>
                  <dd style={{ margin: 0 }}>{g.priceChf === 0 ? t('d.gr.free') : <Money chf={g.priceChf} lang={lang} per={unit} />}</dd>
                </>
              ) : null}
              {(g.priceChanges ?? []).map((c) => (
                <dd key={c.from} className="pd-k" style={{ margin: 0, gridColumn: 2 }}>
                  {fmtDate(c.from, lang, 1)}: <Money chf={c.priceChf} lang={lang} per={unit} />
                </dd>
              ))}
              {g.subsidyChf !== undefined ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.subsidy')}</dt>
                  <dd style={{ margin: 0 }}>
                    <Money chf={g.subsidyChf} lang={lang} per={d.subsidyPer ? t(`d.gr.unit.${d.subsidyPer}`) : undefined} />
                  </dd>
                  {/* B6 (Y8, QW5): what the days held pay (prorated by day), a month's amount, and the first payslip. */}
                  {d.pay ? (
                    <dd className="pd-k" style={{ margin: 0, gridColumn: 2 }} data-testid="grant-pay">
                      {[
                        d.pay.per === 'year' ? t('d.b6.monthly', { chf: formatChf(d.pay.monthlyChf, lang, Number.isInteger(d.pay.monthlyChf) ? {} : { decimals: 2 }) }) : null,
                        d.pay.prorated ? t('d.b6.held', { chf: formatChf(d.pay.heldChf, lang, Number.isInteger(d.pay.heldChf) ? {} : { decimals: 2 }), from: fmtDate(d.pay.from, lang, 1), to: fmtDate(d.pay.lastDay, lang, 1) }) : null,
                        d.pay.firstPay && g.from >= `${today.slice(0, 7)}-01` ? t('d.b6.firstPay', { day: fmtDate(d.pay.firstPay.payOn, lang, 1) }) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  ) : null}
                </>
              ) : null}
              {g.reviewOn ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.review')}</dt>
                  <dd style={{ margin: 0 }}>{fmtDate(g.reviewOn, lang, 1)}</dd>
                </>
              ) : null}
              {g.condition ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.condition')}</dt>
                  <dd style={{ margin: 0 }}>
                    {g.condition.metAt
                      ? t('d.p3.conditionMet', { doc: t(`d.doc.${g.condition.document}`) })
                      : t('d.p3.conditionOpen', { doc: g.condition.text || t(`d.doc.${g.condition.document}`), date: fmtDate(g.condition.by, lang, 1) })}
                  </dd>
                </>
              ) : null}
              {g.suspensions?.length ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.suspensions')}</dt>
                  <dd style={{ margin: 0, display: 'flex', flexDirection: 'column' }}>
                    {g.suspensions.map((s) => (
                      <span key={s.from}>{t('d.p3.suspended', { from: fmtDate(s.from, lang, 1), to: fmtDate(s.to, lang, 1), reason: s.reason })}</span>
                    ))}
                  </dd>
                </>
              ) : null}
            </dl>
          </section>

          <section className="pd-card" data-testid="grant-payments">
            <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.payments', { year })}</h2>
            {d.payments.length === 0 ? (
              <p className="pd-k" style={{ margin: 0 }}>
                {t('d.gr.page.noPayments')}
              </p>
            ) : (
              <table className="pd-table">
                <thead>
                  <tr>
                    <th>{t('d.gr.page.month')}</th>
                    {cols.fee ? <th className="num">{t('d.gr.page.fee')}</th> : null}
                    {cols.credit ? <th className="num">{t('d.gr.page.credits')}</th> : null}
                    {cols.paid ? <th className="num">{t('d.gr.page.paidOut')}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {d.payments.map((p) => (
                    <tr key={p.month}>
                      <td>{fmtMonth(p.month, lang)}</td>
                      {cols.fee ? <td className="num">{p.feeChf ? <Money chf={p.feeChf} lang={lang} /> : '–'}</td> : null}
                      {cols.credit ? <td className="num">{p.creditChf ? <Money chf={p.creditChf} lang={lang} /> : '–'}</td> : null}
                      {cols.paid ? <td className="num">{p.subsidyChf ? <Money chf={p.subsidyChf} lang={lang} /> : '–'}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {g.kind === 'permit' || g.kind === 'carpoolPermit' ? (
            <section className="pd-card" data-testid="grant-releases">
              <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.releases')}</h2>
              <p style={{ margin: 0 }}>
                {d.releases.count ? t('d.gr.page.releasesLine', { n: d.releases.count, r: d.releases.rebooked }) : <span className="pd-k">{t('d.gr.page.noReleases')}</span>}
                {d.releases.last ? <span className="pd-k"> · {t('d.gr.page.lastRelease', { date: fmtDate(d.releases.last, lang) })}</span> : null}
              </p>
            </section>
          ) : null}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <DeskNote kind="grant" id={g.id} name={firstName} />

          <section className="pd-card" data-testid="grant-origin">
            <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.origin')}</h2>
            <dl className="dk-dl" style={{ margin: 0 }}>
              <dt className="pd-k">{t('d.gr.page.request')}</dt>
              <dd style={{ margin: 0 }}>
                <a href={href('requests', g.requestId)}>{g.requestId}</a>
                {d.request ? <span className="pd-k"> · {t(`d.status.${d.request.status}`)}</span> : null}
              </dd>
              {d.request?.roundId ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.round')}</dt>
                  <dd style={{ margin: 0 }}>
                    <a href={href('rounds', d.request.roundId)}>{d.request.roundName ? l(d.request.roundName) : d.request.roundId}</a>
                  </dd>
                </>
              ) : null}
              {d.request?.decidedAt ? (
                <>
                  <dt className="pd-k">{t('d.gr.page.decided')}</dt>
                  <dd style={{ margin: 0 }}>
                    {fmtDate(d.request.decidedAt, lang, 1)}
                    {d.request.by ? <span className="pd-k"> · {deskNames[d.request.by] ?? (d.request.by === 'system' ? t('d.audit.system') : d.request.by)}</span> : null}
                  </dd>
                </>
              ) : null}
              {d.request?.madeByDesk ? <dd style={{ margin: 0, gridColumn: '1 / -1' }} className="pd-k">{t('d.gr.page.byDesk')}</dd> : null}
            </dl>
          </section>

          <section className="pd-card" data-testid="grant-changes">
            <h2 style={{ marginBottom: 8 }}>{t('d.request.history')}</h2>
            {g.changes?.length ? (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {[...g.changes].reverse().map((c, i) => (
                  <li key={i}>
                    {l(grantText(c.text, today))} <span className="pd-k">{fmtDate(c.at.slice(0, 10), lang)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pd-k" style={{ margin: 0 }}>
                {t('d.gr.page.noChanges')}
              </p>
            )}
            {/* R2 (run 5 A-10): one History card; the audit log's lines (this grant and its request) on demand. */}
            <AuditTrail kind="grant" id={g.id} />
          </section>

          {d.previous || d.next ? (
            <section className="pd-card" data-testid="grant-chain">
              <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.chain')}</h2>
              <dl className="dk-dl" style={{ margin: 0 }}>
                {d.previous ? (
                  <>
                    <dt className="pd-k">{t('d.gr.page.previous')}</dt>
                    <dd style={{ margin: 0 }}>
                      <a href={href('grants', d.previous.id)}>{d.previous.id}</a>
                      <span className="pd-k"> · {fmtDate(d.previous.from, lang)} – {fmtDate(d.previous.to, lang)}</span>
                    </dd>
                  </>
                ) : null}
                {d.next ? (
                  <>
                    <dt className="pd-k">{t('d.gr.page.next')}</dt>
                    <dd style={{ margin: 0 }}>
                      <a href={href('grants', d.next.id)}>{d.next.id}</a>
                      <span className="pd-k"> · {fmtDate(d.next.from, lang)} – {fmtDate(d.next.to, lang)}</span>
                    </dd>
                  </>
                ) : null}
              </dl>
            </section>
          ) : null}

          {d.crew ? (
            <section className="pd-card" data-testid="grant-crew">
              <h2 style={{ marginBottom: 8 }}>{t('d.gr.page.crew')}</h2>
              <dl className="dk-dl" style={{ margin: 0 }}>
                <dt className="pd-k">{t('d.gr.driver')}</dt>
                <dd style={{ margin: 0 }}>
                  <a href={href('people', d.crew.driver.id)}>{d.crew.driver.name}</a>
                </dd>
                <dt className="pd-k">{t('d.gr.page.passengers')}</dt>
                <dd style={{ margin: 0, display: 'flex', flexDirection: 'column' }}>
                  {d.crew.passengers.map((p) => (
                    <span key={p.id}>
                      <a href={href('people', p.id)}>{p.name}</a>
                    </span>
                  ))}
                </dd>
              </dl>
              <a href={href('crews')} className="pd-k">
                {d.crew.id}
              </a>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
