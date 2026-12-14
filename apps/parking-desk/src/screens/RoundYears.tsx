import { useState } from 'react';
import type { RoundYear } from '@pareto/parking/contract';
import { CardHead, href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { useCompany } from '../lib/data.js';
import { fmtDate, fmtNum } from '../lib/format.js';
import { LOCALE } from '../reports/i18n.js';
import { RoundStatus, RoundsTabs } from './Rounds.js';

/**
 * Reports review U3 (Cyprien 14 Dec): the yearly rounds side by side: demand against spaces, what
 * each tier got, how many got a space later from the waitlist and how long they waited, and how many
 * were still waiting at each month end.
 */
export function RoundYears() {
  const { t } = useI18n();
  const res = useRoute('GET /api/rounds/years', {});
  return (
    <>
      <ScreenHead id="A3" title={t('d.rounds.title')} />
      <RoundsTabs tab="years" />
      <Show res={res}>{(v) => (v.rounds.length ? <YearsBody rounds={v.rounds} /> : <p className="pd-k">{t('d.ry.none')}</p>)}</Show>
    </>
  );
}

function YearsBody({ rounds }: { rounds: RoundYear[] }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const siteName = (id?: string) => (id ? (company?.sites.find((s) => s.id === id)?.name ?? id) : '–');
  const n = (x: number | undefined) => (x === undefined ? '–' : fmtNum(x, lang));
  const withMonths = rounds.filter((r) => r.waitingByMonth.length);
  const [pick, setPick] = useState(withMonths[0]?.roundId ?? '');
  const shown = withMonths.find((r) => r.roundId === pick) ?? withMonths[0];
  const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', month: 'short', year: 'numeric' });
  return (
    <>
      <section className="pd-card">
        <CardHead title={t('d.ry.rounds')} />
        <div className="rp-scroll">
          <table className="pd-table">
            <thead>
              <tr>
                <th>{t('d.rounds.round')}</th>
                <th>{t('d.rounds.status')}</th>
                <th className="num">{t('d.ry.capacity')}</th>
                <th className="num">{t('d.ry.requests')}</th>
                <th className="num">{t('d.ry.demand')}</th>
                <th className="num">{t('d.ry.refusedBefore')}</th>
                <th className="num">{t('d.ry.granted')}</th>
                <th className="num">{t('d.ry.waitlisted')}</th>
                <th className="num">{t('d.ry.late')}</th>
                <th className="num">{t('d.ry.fromWaitlist')}</th>
                <th className="num">{t('d.ry.waitDays')}</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map((r) => (
                <tr key={r.roundId}>
                  <td>
                    <a href={href('rounds', r.roundId)}>{l(r.name)}</a>
                    <div className="pd-k">{t('d.ry.fromSite', { date: fmtDate(r.from, lang), site: siteName(r.siteId) })}</div>
                  </td>
                  <td>
                    <RoundStatus status={r.status} />
                  </td>
                  <td className="num">{n(r.capacity)}</td>
                  <td className="num">{n(r.requests)}</td>
                  <td className="num">{r.capacity ? fmtNum(r.requests / r.capacity, lang, 2) : '–'}</td>
                  <td className="num">{n(r.refusedBefore)}</td>
                  <td className="num">{r.granted === undefined ? <span className="pd-k" title={t('d.ry.notRun')}>–</span> : n(r.granted)}</td>
                  <td className="num">{n(r.waitlisted)}</td>
                  <td className="num">{n(r.late)}</td>
                  <td className="num">{r.granted === undefined ? '–' : n(r.fromWaitlist)}</td>
                  <td className="num">{r.waitDaysMedian === null ? '–' : t('d.ry.days', { n: r.waitDaysMedian })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="rp-row">
        <section className="pd-card rp-main">
          <CardHead title={t('d.ry.tiers')} />
          <div className="rp-scroll">
            <table className="pd-table rp-compact">
              <thead>
                <tr>
                  <th>{t('d.rounds.round')}</th>
                  <th>{t('d.ry.tier')}</th>
                  <th className="num">{t('d.ry.candidates')}</th>
                  <th className="num">{t('d.ry.granted')}</th>
                  <th className="num">{t('d.ry.cutOff')}</th>
                </tr>
              </thead>
              <tbody>
                {rounds
                  .filter((r) => r.tiers.length)
                  .flatMap((r) =>
                    r.tiers.map((x, i) => (
                      <tr key={`${r.roundId}-${x.tierId}`}>
                        <td>{i === 0 ? l(r.name) : ''}</td>
                        <td>{l(x.name)}</td>
                        <td className="num">{n(x.candidates)}</td>
                        <td className="num">{n(x.granted)}</td>
                        <td className="num">{x.cutOffRank === null ? '–' : n(x.cutOffRank)}</td>
                      </tr>
                    )),
                  )}
              </tbody>
            </table>
          </div>
        </section>
        {shown ? (
          <section className="pd-card rp-side">
            <CardHead title={t('d.ry.waiting')}>
              {withMonths.length > 1 ? (
                <select className="pd-select" aria-label={t('d.rounds.round')} value={shown.roundId} onChange={(e) => setPick(e.target.value)}>
                  {withMonths.map((r) => (
                    <option key={r.roundId} value={r.roundId}>
                      {l(r.name)}
                    </option>
                  ))}
                </select>
              ) : null}
            </CardHead>
            <WaitingBars r={shown} monthName={monthName} />
          </section>
        ) : null}
      </div>
    </>
  );
}

/** People still waiting at each month end, as bars with their count. */
function WaitingBars({ r, monthName }: { r: RoundYear; monthName(m: string): string }) {
  const max = Math.max(1, ...r.waitingByMonth.map((m) => m.waiting));
  return (
    <div className="rp-bars">
      {r.waitingByMonth.map((m) => (
        <div key={m.month} className="rp-barrow">
          <span>{monthName(m.month)}</span>
          <svg className="rp-svg" viewBox="0 0 200 12" role="img" aria-label={String(m.waiting)}>
            <rect x={0} y={2} width={200} height={8} rx={2} fill="currentColor" fillOpacity={0.08} />
            <rect x={0} y={2} width={(200 * m.waiting) / max} height={8} rx={2} fill="#1d4ed8" />
          </svg>
          <span className="num">{m.waiting}</span>
        </div>
      ))}
    </div>
  );
}
