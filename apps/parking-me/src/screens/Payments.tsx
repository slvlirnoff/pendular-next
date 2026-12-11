import { useState } from 'react';
import type { Statement } from '@pareto/parking/contract';
import { formatChf, Show, Tabs, useI18n, useRoute, Segmented } from '@pareto/parking-ui';
import { fmtDay } from '../lib/ui.js';
import { to } from '../lib/nav.js';

const monthName = (m: string, lang: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { timeZone: 'UTC', month: 'long' });

/** P7 (M10): "What I pay and receive", month by month from the payroll lines, newest first. */
export function Payments({ today }: { today: string }) {
  const { t } = useI18n();
  const thisYear = Number((today || new Date().toISOString()).slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const res = useRoute('GET /api/me/statement', { query: { year } });
  return (
    <>
      <Segmented size="s" label={t('m.pay.year')} value={String(year)} onChange={(y) => setYear(Number(y))} items={[thisYear, thisYear - 1].map((y) => ({ id: String(y), label: String(y) }))} />
      <Show res={res}>{(s) => <StatementView s={s} />}</Show>
      <a className="pd-k" href={to.messages('payment')}>{t('m.ben.payAsk')}</a>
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
      {/* N10: the newest month open; older months fold to one line (their lines repeat month after month). */}
      {(all ? s.months : s.months.slice(0, 3)).map((m, i) => (
        <details key={m.month} className="pd-card me-month-pay" open={i === 0} aria-label={monthName(m.month, lang)} data-testid="pay-month">
          <summary className="me-opt-head">
            <b style={{ textTransform: 'capitalize' }}>{monthName(m.month, lang)}</b>
            <b className="me-nowrap">{chf(m.netChf)}</b>
          </summary>
          <table className="pd-table me-pay-lines">
            <tbody>
              {m.lines.map((x, j) => (
                <tr key={j}>
                  <td>{l(x.text)}</td>
                  <td className="num me-nowrap">{chf(x.chf)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <span className="pd-k">{t(m.status === 'open' ? 'm.pay.open' : 'm.pay.onPayslip', { date: fmtDay(m.payOn, lang, { day: 'numeric', month: 'short' }) })}</span>
        </details>
      ))}
      {!all && s.months.length > 3 ? (
        <button type="button" className="pd-btn" onClick={() => setAll(true)}>
          {t('m.pay.allMonths', { n: s.months.length - 3 })}
        </button>
      ) : null}
      <section className="pd-card me-stack" data-testid="pay-year">
        <div className="me-opt-head">
          <b>{t('m.pay.yearSoFar')}</b>
          <b className="me-nowrap">{chf(s.totals.netChf)}</b>
        </div>
        <span className="pd-k">{t('m.pay.yearLine', { received: formatChf(s.totals.receivedChf, lang, { decimals: 2 }), paid: formatChf(s.totals.paidChf, lang, { decimals: 2 }) })}</span>
      </section>
    </>
  );
}
