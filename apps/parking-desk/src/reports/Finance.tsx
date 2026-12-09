import { useState } from 'react';
import type { FinanceView, WhatIfBody, WhatIfResult } from '@pareto/parking/contract';
import { formatChf, Money, ScreenHead, Show, Stat, useApi, useRoute } from '@pareto/parking-ui';
import { LOCALE, useRt } from './i18n.js';
import { short } from './model.js';
import { CardHead, FileButton, Field, Swatch, useTip } from './parts.js';

const REVENUE = '#1d4ed8';
const COST = '#d98a3d';

/** A8: revenue and cost by month and cost centre, net vs budget, payroll export, what-if. */
export function Finance() {
  const clock = useRoute('GET /api/demo/clock', {});
  return <Show res={clock}>{(c) => <FinanceScreen thisMonth={c.now.slice(0, 7)} />}</Show>;
}

function FinanceScreen({ thisMonth }: { thisMonth: string }) {
  const { t, lang } = useRt();
  const [month, setMonth] = useState(thisMonth);
  const [whatIf, setWhatIf] = useState(false);
  const res = useRoute('GET /api/finance', { query: { month } });
  const monthName = (m: string, o: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', ...o });
  const months = Array.from({ length: 12 }, (_, i) => `${thisMonth.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`).reverse();

  return (
    <>
      <div className="rp-head">
        <ScreenHead id="A8" title={t('d.finance.title')} sub={t('r.fin.sub', { month: monthName(month) })} />
        <div className="rp-filters">
          <Field label={t('r.fin.month')}>
            <select className="pd-select" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          </Field>
          <button type="button" className="pd-btn" aria-expanded={whatIf} onClick={() => setWhatIf(!whatIf)}>
            {t('r.fin.whatif')}
          </button>
          <FileButton
            primary
            route="GET /api/exports/payroll.xlsx"
            args={{ query: { month } }}
            file={`payroll-${month}.xlsx`}
            csv={{ route: 'GET /api/exports/payroll.csv', args: { query: { month } }, file: `payroll-${month}.csv` }}
          >
            {t('r.fin.payroll', { month: monthName(month, { month: 'short', year: 'numeric' }) })}
          </FileButton>
        </div>
      </div>
      {whatIf ? <WhatIf /> : null}
      <Show res={res}>{(f) => <FinanceBody f={f} month={month} onMonth={setMonth} monthName={monthName} />}</Show>
    </>
  );
}

function FinanceBody({ f, month, onMonth, monthName }: { f: FinanceView; month: string; onMonth(m: string): void; monthName(m: string, o?: Intl.DateTimeFormatOptions): string }) {
  const { t, lang } = useRt();
  const revenue = f.lines.filter((l) => l.month > 0).reduce((a, l) => a + l.month, 0);
  const spent = f.lines.filter((l) => l.month < 0).reduce((a, l) => a + l.month, 0);
  const hasBudget = f.lines.some((l) => l.budget !== undefined);
  const holdersMax = Math.max(1, ...f.holders.map((h) => h.count));
  const ccMax = Math.max(1, ...f.byCostCentre.map((c) => Math.abs(c.month)));
  return (
    <>
      <div className="pd-stats">
        <Stat label={t('r.fin.revenue')} value={formatChf(revenue, lang)} sub={t('r.fin.revenueSub')} />
        <Stat label={t('r.fin.spent')} value={formatChf(-spent, lang)} sub={t('r.fin.spentSub')} />
        <Stat
          label={t('r.fin.net')}
          value={<span style={{ color: f.net.month < 0 ? 'var(--signal)' : 'var(--accent)' }}>{formatChf(f.net.month, lang, { sign: true })}</span>}
          sub={f.net.budget !== undefined ? t('r.fin.vsBudget', { budget: formatChf(f.net.budget, lang) }) : t('r.fin.noBudget')}
        />
      </div>

      <div className="rp-row">
        <section className="pd-card rp-main" style={{ padding: 0 }}>
          <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
            <h2>{t('r.fin.ledger')}</h2>
          </div>
          <div className="rp-scroll">
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('r.fin.line')}</th>
                  <th>{t('r.fin.basis')}</th>
                  <th className="num">{monthName(month, { month: 'short', year: 'numeric' })}</th>
                  <th className="num">{t('r.fin.ytd')}</th>
                  {hasBudget ? <th className="num">{t('r.fin.budget')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {f.lines.map((l) => (
                  <tr key={l.kind}>
                    <td>{t(`r.ledger.${l.kind}`)}</td>
                    <td className="pd-k">{l.basis}</td>
                    <td className="num">
                      <Money chf={l.month} lang={lang} />
                    </td>
                    <td className="num">
                      <Money chf={l.yearToDate} lang={lang} />
                    </td>
                    {hasBudget ? <td className="num">{l.budget !== undefined ? <Money chf={l.budget} lang={lang} /> : '–'}</td> : null}
                  </tr>
                ))}
                <tr className="rp-total">
                  <td>{t('r.fin.net')}</td>
                  <td />
                  <td className="num">
                    <Money chf={f.net.month} lang={lang} sign />
                  </td>
                  <td className="num">
                    <Money chf={f.net.yearToDate} lang={lang} sign />
                  </td>
                  {hasBudget ? <td className="num">{f.net.budget !== undefined ? <Money chf={f.net.budget} lang={lang} /> : '–'}</td> : null}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section className="pd-card rp-side">
          <CardHead title={t('r.fin.holders')} note={t('r.fin.holdersSub')} />
          <div className="rp-bars">
            {f.holders.map((h) => (
              <div key={h.kind} className="rp-barrow">
                <span>{h.kind}</span>
                <span className="pd-bar">
                  <span style={{ width: `${(h.count / holdersMax) * 100}%`, background: 'var(--accent)' }} />
                </span>
                <span className="num">
                  {h.count} <span className="pd-k">{h.changeYear ? `${h.changeYear > 0 ? '+' : '−'}${Math.abs(h.changeYear)}` : '±0'}</span>
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="rp-row">
        <section className="pd-card rp-main">
          <CardHead title={t('r.fin.byMonth', { year: f.year })}>
            <span className="rp-legend">
              <Swatch color={REVENUE}>{t('r.fin.revenue')}</Swatch>
              <Swatch color={COST}>{t('r.fin.cost')}</Swatch>
            </span>
          </CardHead>
          <MonthChart f={f} month={month} onMonth={onMonth} monthName={monthName} />
        </section>
        <section className="pd-card rp-side" style={{ padding: 0 }}>
          <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
            <h2>{t('r.fin.byCc')}</h2>
          </div>
          <div className="rp-scroll">
            <table className="pd-table">
              <thead>
                <tr>
                  <th>{t('r.fin.cc')}</th>
                  <th />
                  <th className="num">{monthName(month, { month: 'short' })}</th>
                  <th className="num">{t('r.fin.ytd')}</th>
                </tr>
              </thead>
              <tbody>
                {[...f.byCostCentre]
                  .sort((a, b) => b.month - a.month)
                  .map((c) => (
                    <tr key={c.costCentre}>
                      <td>{c.costCentre}</td>
                      <td style={{ width: '30%' }}>
                        <span className="pd-bar" aria-hidden="true">
                          <span style={{ width: `${(Math.abs(c.month) / ccMax) * 100}%`, background: c.month < 0 ? COST : REVENUE }} />
                        </span>
                      </td>
                      <td className="num">
                        <Money chf={c.month} lang={lang} />
                      </td>
                      <td className="num">
                        <Money chf={c.yearToDate} lang={lang} />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

/** Revenue and cost side by side per month, one axis in CHF; a click picks the month. */
function MonthChart({ f, month, onMonth, monthName }: { f: FinanceView; month: string; onMonth(m: string): void; monthName(m: string, o?: Intl.DateTimeFormatOptions): string }) {
  const { t, lang } = useRt();
  const { tip, on } = useTip();
  const W = 640;
  const H = 200;
  const pad = { l: 44, r: 8, t: 8, b: 22 };
  const max = Math.max(1, ...f.byMonth.flatMap((m) => [m.revenue, -m.cost]));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const y = (v: number) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  const slot = (W - pad.l - pad.r) / f.byMonth.length;
  const bw = Math.min(14, slot / 2 - 3);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img" aria-label={t('r.fin.byMonth', { year: f.year })}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={v === 0 ? 1 : 0.5} />
            <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" className="rp-axis">
              {short(v, LOCALE[lang])}
            </text>
          </g>
        ))}
        {f.byMonth.map((m, i) => {
          const x = pad.l + i * slot + slot / 2;
          const sel = m.month === month;
          return (
            <g
              key={m.month}
              className="rp-hit"
              onClick={() => onMonth(m.month)}
              {...on(
                <>
                  <b>{monthName(m.month)}</b>
                  <div>
                    {t('r.fin.revenue')}: {formatChf(m.revenue, lang)}
                  </div>
                  <div>
                    {t('r.fin.cost')}: {formatChf(-m.cost, lang)}
                  </div>
                  <div>
                    {t('r.fin.net')}: {formatChf(m.revenue + m.cost, lang, { sign: true })}
                  </div>
                </>,
              )}
            >
              <rect x={x - slot / 2} y={pad.t} width={slot} height={H - pad.t - pad.b} fill={sel ? 'var(--accent-tint)' : 'transparent'} />
              <path d={bar(x - bw - 1, y(m.revenue), bw, y(0))} fill={REVENUE} />
              <path d={bar(x + 1, y(-m.cost), bw, y(0))} fill={COST} />
              <text x={x} y={H - 6} textAnchor="middle" className="rp-axis" style={{ fontWeight: sel ? 700 : 400 }}>
                {monthName(m.month, { month: 'narrow' })}
              </text>
            </g>
          );
        })}
      </svg>
      {tip}
    </div>
  );
}

/** A bar with 4px rounded top corners, anchored square on the baseline. */
function bar(x: number, yTop: number, w: number, y0: number): string {
  const h = Math.max(0, y0 - yTop);
  const r = Math.min(4, w / 2, h);
  return `M${x},${y0} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + w - r} Q${x + w},${yTop} ${x + w},${yTop + r} V${y0} Z`;
}

function niceStep(max: number): number {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function WhatIf() {
  const { t, lang } = useRt();
  const { client } = useApi();
  const [body, setBody] = useState<WhatIfBody>({});
  const [res, setRes] = useState<WhatIfResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const num = (k: keyof WhatIfBody) => (
    <input
      className="pd-select"
      type="number"
      value={body[k] ?? ''}
      onChange={(e) => {
        const v = e.target.value;
        const next = { ...body };
        if (v === '') delete next[k];
        else next[k] = Number(v);
        setBody(next);
      }}
      style={{ width: 110 }}
    />
  );
  return (
    <section className="pd-card rp-whatif">
      <CardHead title={t('r.fin.whatif')} note={t('r.fin.wi.hint')} />
      <form
        className="rp-filters"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          try {
            setRes(await client.call('POST /api/finance/whatif', { body }));
          } catch (x) {
            setErr((x as Error).message);
          }
        }}
      >
        <Field label={t('r.fin.wi.spaces')}>{num('spacesPct')}</Field>
        <Field label={t('r.fin.wi.price')}>{num('permitPriceChf')}</Field>
        <Field label={t('r.fin.wi.ptPct')}>{num('ptSubsidyPct')}</Field>
        <Field label={t('r.fin.wi.ptCap')}>{num('ptSubsidyCapChf')}</Field>
        <button type="submit" className="pd-btn pri">
          {t('r.fin.wi.run')}
        </button>
        <button
          type="button"
          className="pd-btn"
          onClick={() => {
            setBody({});
            setRes(null);
          }}
        >
          {t('r.fin.wi.reset')}
        </button>
      </form>
      {err ? <p className="pd-error">{err}</p> : null}
      {res ? (
        <div className="pd-stats">
          <Stat label={t('r.fin.wi.lost')} value={res.permitsLost} />
          <Stat label={t('r.fin.wi.gained')} value={res.permitsGained} />
          <Stat label={t('r.fin.wi.revenue')} value={formatChf(res.revenueChangeChf, lang, { sign: true })} />
          <Stat label={t('r.fin.wi.cost')} value={formatChf(res.costChangeChf, lang, { sign: true })} />
          <Stat label={t('r.fin.wi.co2')} value={`${res.co2ChangeT > 0 ? '+' : res.co2ChangeT < 0 ? '−' : ''}${Math.abs(res.co2ChangeT)} t`} />
        </div>
      ) : null}
    </section>
  );
}
