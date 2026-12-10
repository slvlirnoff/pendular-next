import { useState } from 'react';
import type { Statement } from '@pareto/parking/contract';
import { formatChf, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtDay } from '../lib/ui.js';

const monthName = (m: string, lang: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { timeZone: 'UTC', month: 'long' });

/** P7 (M10): "What I pay and receive", month by month from the payroll lines, newest first. */
export function Payments({ today }: { today: string }) {
  const { t } = useI18n();
  const thisYear = Number((today || new Date().toISOString()).slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const res = useRoute('GET /api/me/statement', { query: { year } });
  return (
    <>
      <p className="pd-k">{t('m.pay.sub')}</p>
      <div role="group" aria-label={t('m.pay.year')} style={{ display: 'flex', gap: 6, margin: '4px 0 10px' }}>
        {[thisYear, thisYear - 1].map((y) => (
          <button key={y} type="button" className={`pd-btn${y === year ? ' pri' : ''}`} aria-pressed={y === year} onClick={() => setYear(y)}>
            {y}
          </button>
        ))}
      </div>
      <Show res={res}>{(s) => <StatementView s={s} />}</Show>
      <p className="pd-k">{t('m.pay.ask')}</p>
    </>
  );
}

function StatementView({ s }: { s: Statement }) {
  const { t, l, lang } = useI18n();
  const chf = (v: number) => formatChf(v, lang, { sign: true, decimals: 2 });
  const [all, setAll] = useState(false);
  if (!s.months.length) return <p className="pd-k">{t('m.pay.none', { year: s.year })}</p>;
  return (
    <>
      {(all ? s.months : s.months.slice(0, 3)).map((m) => (
        <section key={m.month} className="pd-card me-stack" aria-label={monthName(m.month, lang)} data-testid="pay-month">
          <div className="me-opt-head">
            <b style={{ textTransform: 'capitalize' }}>{monthName(m.month, lang)}</b>
            <b>{chf(m.netChf)}</b>
          </div>
          <table className="pd-table">
            <tbody>
              {m.lines.map((x, i) => (
                <tr key={i}>
                  <td>{l(x.text)}</td>
                  <td className="num">{chf(x.chf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <span className="pd-k">{t(m.status === 'open' ? 'm.pay.open' : 'm.pay.onPayslip', { date: fmtDay(m.payOn, lang, { day: 'numeric', month: 'short' }) })}</span>
        </section>
      ))}
      {!all && s.months.length > 3 ? (
        <button type="button" className="pd-btn" onClick={() => setAll(true)}>
          {t('m.pay.allMonths', { n: s.months.length - 3 })}
        </button>
      ) : null}
      <section className="pd-card me-stack" data-testid="pay-year">
        <div className="me-opt-head">
          <b>{t('m.pay.yearSoFar')}</b>
          <b>{chf(s.totals.netChf)}</b>
        </div>
        <span className="pd-k">{t('m.pay.yearLine', { received: formatChf(s.totals.receivedChf, lang, { decimals: 2 }), paid: formatChf(s.totals.paidChf, lang, { decimals: 2 }) })}</span>
      </section>
    </>
  );
}
