import { useState } from 'react';
import type { FinanceView, WhatIfBody, WhatIfResult } from '@pareto/parking/contract';
import { FormActions, formatChf, Money, Panel, ScreenHead, Show, Stat, useApi, useRoute } from '@pareto/parking-ui';
import { useAccess } from '../lib/roles.js';
import { useModules } from '../lib/modules.js';
import { ledgerKindShown } from '@pareto/parking/contract';
import { fmtNum } from '../lib/format.js';
import { tr } from '../lib/task.js';
import { LOCALE, useRt } from './i18n.js';
import { useCompany, useNames } from '../lib/data.js';
import { errorText } from '../lib/errors.js';
import { short, spacesToPct, whatIfLines, whatIfPeople, type WhatIfLine } from './model.js';
import { CardHead, Field, FileButton, FinanceTabs, Swatch, useTip } from './parts.js';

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
  const canPayroll = useAccess()?.see.includes('payroll') ?? false;
  const mock = useApi().mock;
  // Modules (14 Dec): the what-if (spaces and prices) and the parking cost PDF are parking's.
  const parkingOn = useModules().parking;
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
          {parkingOn ? (
            <>
              <button type="button" className="pd-btn" aria-expanded={whatIf} onClick={() => setWhatIf(!whatIf)}>
                {t('r.fin.whatif')}
              </button>
              <FileButton route="GET /api/exports/parking-costs.pdf" args={{ query: { year: Number(month.slice(0, 4)) } }} file={`parking-costs-${month.slice(0, 4)}.pdf`} disabled={mock} title={mock ? t('r.ms.reportMock') : t('r.fin.pdfSub')}>
                {t('r.fin.pdf', { year: month.slice(0, 4) })}
              </FileButton>
            </>
          ) : null}
        </div>
      </div>
      {canPayroll ? <FinanceTabs value="finance" /> : null}
      {whatIf && parkingOn ? <WhatIf onClose={() => setWhatIf(false)} /> : null}
      <Show res={res}>{(f) => <FinanceBody f={f} month={month} onMonth={setMonth} monthName={monthName} />}</Show>
    </>
  );
}

function FinanceBody({ f, month, onMonth, monthName }: { f: FinanceView; month: string; onMonth(m: string): void; monthName(m: string, o?: Intl.DateTimeFormatOptions): string }) {
  const { t, lang } = useRt();
  // Modules (14 Dec): a line of a switched-off module goes unless it holds an amount this year (history).
  const mods = useModules();
  const lines = f.lines.filter((l) => ledgerKindShown(l.kind, mods, l.month !== 0 || l.yearToDate !== 0));
  const revenue = f.lines.filter((l) => l.month > 0).reduce((a, l) => a + l.month, 0);
  const spent = f.lines.filter((l) => l.month < 0).reduce((a, l) => a + l.month, 0);
  const hasBudget = f.lines.some((l) => l.budget !== undefined);
  const holdersMax = Math.max(1, ...f.holders.map((h) => h.count));
  return (
    <>
      <div className="pd-stats">
        {mods.parking || revenue ? <Stat label={t('r.fin.revenue')} value={formatChf(revenue, lang)} sub={t('r.fin.revenueSub')} /> : null}
        <Stat label={t('r.fin.spent')} value={formatChf(-spent, lang)} sub={mods.parking ? t('r.fin.spentSub') : [mods.travelExpense ? t('d.mo.fin.refunds') : '', mods.fleet ? t('d.mo.fin.fleet') : ''].filter(Boolean).join(', ')} />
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
                {lines.map((l) => (
                  <tr key={l.kind}>
                    <td>{t(`r.ledger.${l.kind}`)}</td>
                    <td className="pd-k">{l.basisText ? tr(t, { ...l.basisText, fallback: l.basis }) : l.basis}</td>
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
      </div>

      {f.byCarPark?.length ? <CarParks rows={f.byCarPark} /> : null}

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
        {mods.parking || f.holders.some((h) => h.count) ? (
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
        ) : null}
      </div>
      <CostCentres f={f} month={month} monthName={monthName} />
    </>
  );
}

/** Fees, charges and credits per car park, year to date; space costs are kept outside the tool (Cyprien 14 Dec). */
function CarParks({ rows }: { rows: NonNullable<FinanceView['byCarPark']> }) {
  const { t, lang } = useRt();
  const sum = (g: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + g(r), 0);
  const spaces = sum((r) => r.spaces);
  const net = sum((r) => r.netChf);
  return (
    <section className="pd-card">
      <CardHead title={t('r.fin.cp.title')} note={t('r.fin.cp.note')} />
      <div className="rp-scroll">
        <table className="pd-table rp-compact">
          <thead>
            <tr>
              <th>{t('r.fin.cp.park')}</th>
              <th className="num">{t('r.fin.cp.spaces')}</th>
              <th className="num">{t('r.fin.cp.permits')}</th>
              <th className="num">{t('r.ledger.permitFee')}</th>
              <th className="num">{t('r.ledger.occasionalFee')}</th>
              <th className="num">{t('r.ledger.visitorCharge')}</th>
              <th className="num">{t('r.fin.cp.credits')}</th>
              <th className="num">{t('r.fin.cp.empty')}</th>
              <th className="num">{t('r.fin.cp.net')}</th>
              <th className="num">{t('r.fin.cp.perSpace')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.carParkId}>
                <td>{r.name}</td>
                <td className="num">{fmtNum(r.spaces, lang)}</td>
                <td className="num">{fmtNum(r.permits, lang)}</td>
                <td className="num"><Money chf={r.permitFeesChf} lang={lang} /></td>
                <td className="num"><Money chf={r.dayParkingChf} lang={lang} /></td>
                <td className="num"><Money chf={r.visitorChf} lang={lang} /></td>
                <td className="num"><Money chf={r.releaseCreditsChf + r.closureCreditsChf} lang={lang} /></td>
                <td className="num"><Money chf={r.releaseCreditsEmptyChf} lang={lang} /></td>
                <td className="num"><Money chf={r.netChf} lang={lang} sign /></td>
                <td className="num">{r.perSpaceChf !== null ? <Money chf={r.perSpaceChf} lang={lang} sign /> : '–'}</td>
              </tr>
            ))}
            {rows.length > 1 ? (
              <tr className="rp-total">
                <td>{t('r.fin.cp.all')}</td>
                <td className="num">{fmtNum(spaces, lang)}</td>
                <td className="num">{fmtNum(sum((r) => r.permits), lang)}</td>
                <td className="num"><Money chf={sum((r) => r.permitFeesChf)} lang={lang} /></td>
                <td className="num"><Money chf={sum((r) => r.dayParkingChf)} lang={lang} /></td>
                <td className="num"><Money chf={sum((r) => r.visitorChf)} lang={lang} /></td>
                <td className="num"><Money chf={sum((r) => r.releaseCreditsChf + r.closureCreditsChf)} lang={lang} /></td>
                <td className="num"><Money chf={sum((r) => r.releaseCreditsEmptyChf)} lang={lang} /></td>
                <td className="num"><Money chf={net} lang={lang} sign /></td>
                <td className="num">{spaces ? <Money chf={net / spaces} lang={lang} sign /> : '–'}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** G7: what each cost centre was charged: parking net, pool vehicles and travel claims. */
function CostCentres({ f, month, monthName }: { f: FinanceView; month: string; monthName(m: string, o?: Intl.DateTimeFormatOptions): string }) {
  const { t, lang } = useRt();
  const withFleet = f.byCostCentre.some((c) => c.fleet);
  // Modules (14 Dec): the parking columns go when the company runs no parking and nothing was charged.
  const withParking = useModules().parking || f.byCostCentre.some((c) => c.month !== 0 || c.yearToDate !== 0 || !!c.subsidies?.yearToDate);
  const withClaims = f.byCostCentre.some((c) => c.claims && (c.claims.yearToDate !== 0 || c.claims.month !== 0));
  const total = (c: FinanceView['byCostCentre'][number]) => c.yearToDate + (c.subsidies?.yearToDate ?? 0) + (c.fleet?.yearToDate ?? 0) + (c.claims?.yearToDate ?? 0);
  const rows = [...f.byCostCentre].sort((a, b) => total(b) - total(a));
  const ccMax = Math.max(1, ...rows.map((c) => Math.abs(total(c))));
  const sum = (g: (c: FinanceView['byCostCentre'][number]) => number) => rows.reduce((a, c) => a + g(c), 0);
  return (
    <section className="pd-card" style={{ padding: 0, marginTop: 16 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.fin.byCc')}</h2>
        <span className="pd-k">{t('r.fin.ccNote')}</span>
      </div>
      <div className="rp-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('r.fin.cc')}</th>
              {withParking ? <th className="num">{t('r.fin.ccParking', { month: monthName(month, { month: 'short' }) })}</th> : null}
              {withParking ? <th className="num">{t('r.fin.ccParkingYtd')}</th> : null}
              {withParking ? <th className="num">{t('r.fin.ccSubsidies')}</th> : null}
              {withFleet ? <th className="num">{t('r.fin.ccFleet')}</th> : null}
              {withClaims ? <th className="num">{t('r.fin.ccClaims')}</th> : null}
              <th className="num">{t('r.fin.ccTotal')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.costCentre}>
                <td>{c.costCentre}</td>
                {withParking ? (
                  <>
                    <td className="num">
                      <Money chf={c.month} lang={lang} />
                    </td>
                    <td className="num">
                      <Money chf={c.yearToDate} lang={lang} />
                    </td>
                    <td className="num">
                      <Money chf={c.subsidies?.yearToDate ?? 0} lang={lang} />
                    </td>
                  </>
                ) : null}
                {withFleet ? (
                  <td className="num">
                    <Money chf={c.fleet?.yearToDate ?? 0} lang={lang} />
                  </td>
                ) : null}
                {withClaims ? (
                  <td className="num">
                    <Money chf={c.claims?.yearToDate ?? 0} lang={lang} />
                  </td>
                ) : null}
                <td className="num">
                  <Money chf={total(c)} lang={lang} />
                </td>
                <td style={{ width: '18%' }}>
                  <span className="pd-bar" aria-hidden="true">
                    <span style={{ width: `${(Math.abs(total(c)) / ccMax) * 100}%`, background: total(c) < 0 ? COST : REVENUE }} />
                  </span>
                </td>
              </tr>
            ))}
            <tr className="rp-total">
              <td>{t('r.fin.ccAll')}</td>
              {withParking ? (
                <>
                  <td className="num">
                    <Money chf={sum((c) => c.month)} lang={lang} />
                  </td>
                  <td className="num">
                    <Money chf={sum((c) => c.yearToDate)} lang={lang} />
                  </td>
                  <td className="num">
                    <Money chf={sum((c) => c.subsidies?.yearToDate ?? 0)} lang={lang} />
                  </td>
                </>
              ) : null}
              {withFleet ? (
                <td className="num">
                  <Money chf={sum((c) => c.fleet?.yearToDate ?? 0)} lang={lang} />
                </td>
              ) : null}
              {withClaims ? (
                <td className="num">
                  <Money chf={sum((c) => c.claims?.yearToDate ?? 0)} lang={lang} />
                </td>
              ) : null}
              <td className="num">
                <Money chf={sum(total)} lang={lang} />
              </td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
    </section>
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

function WhatIf({ onClose }: { onClose(): void }) {
  const { t, lang } = useRt();
  const { client } = useApi();
  const names = useNames();
  const company = useCompany();
  const carParkName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;
  const [spaces, setSpaces] = useState('');
  const [price, setPrice] = useState('');
  const [ptPct, setPtPct] = useState('');
  const [ptCap, setPtCap] = useState('');
  const [res, setRes] = useState<WhatIfResult | null>(null);
  const [asked, setAsked] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (label: string, hint: string, v: string, set: (v: string) => void, placeholder: string) => (
    <Field label={label}>
      <input className="dk-input" type="number" value={v} placeholder={placeholder} title={hint} onChange={(e) => set(e.target.value)} />
    </Field>
  );
  const run = async () => {
    setErr(null);
    setBusy(true);
    try {
      const body: WhatIfBody = {};
      const levers: string[] = [];
      if (spaces !== '' && Number(spaces) !== 0) {
        // The API counts in % of the permits held today: ask it for that base once.
        const base = (await client.call('POST /api/finance/whatif', { body: { spacesPct: -100 } })).permitsLost;
        body.spacesPct = spacesToPct(Number(spaces), base);
        levers.push(t(Number(spaces) < 0 ? 'd.wi.askFewer' : 'd.wi.askMore', { n: Math.abs(Number(spaces)) }));
      }
      // Run 5 F-02: the lever is a change ("+10"), added to each car park's own price.
      if (price !== '' && Number(price) !== 0) {
        body.permitPriceChangeChf = Number(price);
        levers.push(t('d.wi.askPrice', { chf: formatChf(Number(price), lang, { sign: true }) }));
      }
      if (ptPct !== '') {
        body.ptSubsidyPct = Number(ptPct);
        levers.push(t('d.wi.askPtPct', { n: Number(ptPct) }));
      }
      if (ptCap !== '') {
        body.ptSubsidyCapChf = Number(ptCap);
        levers.push(t('d.wi.askPtCap', { chf: formatChf(Number(ptCap), lang) }));
      }
      setAsked(levers);
      setRes(await client.call('POST /api/finance/whatif', { body }));
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };
  const lines = res ? whatIfLines(res) : [];
  const people = res ? whatIfPeople(res.people) : [];
  const show = (l: WhatIfLine) => {
    if (l.key === 'permits') return l.value === 0 ? t('d.wi.permitsSame') : t(l.value < 0 ? 'd.wi.permitsFewer' : 'd.wi.permitsMore', { n: Math.abs(l.value) });
    if (l.key === 'co2') return l.value === 0 ? '±0 t' : `${l.value > 0 ? '+' : '−'}${Math.abs(l.value)} t`;
    return formatChf(l.value, lang, { sign: true });
  };
  const sub = (l: WhatIfLine) => (l.key === 'permits' ? '' : l.value === 0 ? t('d.wi.noChange') : t(`d.wi.${l.key}.${l.value > 0 ? 'up' : 'down'}`));
  return (
    <Panel
      title={t('r.fin.whatif')}
      sub={t('r.fin.wi.hint')}
      onClose={onClose}
      testId="whatif"
      footer={
        <FormActions
          onCancel={onClose}
          cancelLabel={t('d.p3.close')}
          danger={
            <button
              type="button"
              className="pd-linkbtn"
              onClick={() => {
                setSpaces('');
                setPrice('');
                setPtPct('');
                setPtCap('');
                setRes(null);
              }}
            >
              {t('r.fin.wi.reset')}
            </button>
          }
        >
          <button type="submit" form="whatif-form" className="pd-btn pri" disabled={busy || (spaces === '' && price === '' && ptPct === '' && ptCap === '')}>
            {t('r.fin.wi.run')}
          </button>
        </FormActions>
      }
    >
      <form
        id="whatif-form"
        className="dk-grid2"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        {field(t('d.wi.spaces'), t('d.wi.spacesHint'), spaces, setSpaces, '-20')}
        {field(t('d.wi.price'), '', price, setPrice, '+10')}
        {field(t('d.wi.ptPct'), '', ptPct, setPtPct, '50')}
        {field(t('d.wi.ptCap'), '', ptCap, setPtCap, '600')}
      </form>
      {err ? <p className="pd-error">{err}</p> : null}
      {res ? (
        <>
          <p className="pd-k" style={{ margin: '4px 0 8px' }}>
            {t('d.wi.if', { levers: asked.join(', ') })}
          </p>
          <div className="pd-stats">
            {lines.map((l) => (
              <Stat key={l.key} label={t(`d.wi.${l.key}`)} value={<span style={{ color: l.tone === 'bad' ? 'var(--signal)' : l.tone === 'good' ? 'var(--accent)' : undefined }}>{show(l)}</span>} sub={sub(l)} />
            ))}
          </div>
          <h3 style={{ margin: '14px 0 6px', fontSize: 13 }}>{t('d.wi.who', { n: people.length + (res.priceHolders ?? []).reduce((a, x) => a + x.holders, 0) })}</h3>
          {/* B8 (Y9, F-02): a new price hits every holder, per car park. */}
          {res.priceHolders?.length ? (
            <ul style={{ margin: '0 0 8px', paddingLeft: 18 }} data-testid="whatif-price-holders">
              {res.priceHolders.map((x) => (
                <li key={x.carParkId}>{t(x.monthlyChangeChf >= 0 ? 'd.b8.wi.payMore' : 'd.b8.wi.payLess', { carPark: carParkName(x.carParkId), n: x.holders, chf: formatChf(Math.abs(x.monthlyChangeChf), lang) })}</li>
              ))}
              <li className="pd-k" style={{ listStyle: 'none', marginLeft: -18 }}>
                {t('d.r3.wi.holdersToday')}
              </li>
            </ul>
          ) : null}
          {people.length === 0 && res.priceHolders?.length ? null : people.length === 0 ? (
            <p className="pd-k">{res.permitsLost || res.permitsGained ? t('d.wi.noList') : t('d.wi.nobody')}</p>
          ) : (
            <div className="rp-scroll" style={{ maxHeight: 260 }}>
              <table className="pd-table">
                <tbody>
                  {people.map((p) => (
                    <tr key={p.employeeId}>
                      <td>
                        {names[p.employeeId] ?? p.employeeId} <span className="pd-k">{p.employeeId}</span>
                      </td>
                      <td>{p.changes.map((c) => t(`d.wi.change.${c}`)).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </Panel>
  );
}
