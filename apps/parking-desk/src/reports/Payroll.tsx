import { useState } from 'react';
import type { PayrollChange, PayrollMonthView, PayrollTravelRow, PayrollYearRow, Statement } from '@pareto/parking/contract';
import { ROLE_ACCESS } from '@pareto/parking/contract';
import type { Lang, TextRef } from '@pareto/parking/types';
import { DataTable, formatChf, href, ScreenHead, SearchBox, Show, Stat, Tabs, useI18n, useListView, useRoute, type Column, type T } from '@pareto/parking-ui';
import { useAction } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';
import { LOCALE } from './i18n.js';
import { CardHead, Field, FileButton, FinanceTabs } from './parts.js';
import { useAccess } from '../lib/roles.js';
import { useModules } from '../lib/modules.js';
import { LEDGER_MODULE } from '@pareto/parking/contract';
import type { CompanyModules } from '@pareto/parking';

type View = 'fixed' | 'days' | 'corrections' | 'travel' | 'year';
type Layout = 'generic' | 'abacus' | 'sap' | 'swissSalary';
const LAYOUTS: Layout[] = ['generic', 'abacus', 'sap', 'swissSalary'];
const DAY_KINDS = new Set(['occasionalFee', 'releaseCredit']);

/** Payroll amounts to the rappen (CHF 30.40), red when deducted. */
function Chf({ v, lang, sign = true }: { v: number; lang: Lang; sign?: boolean }) {
  return <span style={v < 0 && sign ? { color: 'var(--signal)' } : undefined}>{formatChf(v, lang, { decimals: 2, ...(sign ? { sign: true } : {}) })}</span>;
}

const monthName = (m: string, lang: Lang, o: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(LOCALE[lang], { timeZone: 'UTC', ...o });
const nextOf = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
};
const prevOf = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
};

/** A reason the API gives (`payroll.why.*`), with its dates, months and amounts in the reader's words. */
export function whyText(w: TextRef, t: T, lang: Lang): string {
  const p: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(w.params ?? {})) {
    if ((k === 'date' || k === 'at') && typeof v === 'string') p[k] = fmtDate(v, lang);
    else if (k === 'month' && typeof v === 'string') p[k] = monthName(v, lang, { month: 'long' });
    // M1: amounts in rappen (CHF 30.45, not CHF 30).
    else if ((k === 'prev' || k === 'now') && typeof v === 'number') p[k] = formatChf(v, lang, { decimals: 2 });
    else p[k] = v;
  }
  const s = t(w.key, p);
  return s === w.key ? (w.fallback ?? w.key) : s;
}

/** M8: the payroll month for HR: what changed and why, corrections, close, exports; yearly totals per person. */
export function Payroll() {
  const clock = useRoute('GET /api/demo/clock', {});
  return <Show res={clock}>{(c) => <PayrollScreen thisMonth={c.now.slice(0, 7)} today={c.now.slice(0, 10)} />}</Show>;
}

function PayrollScreen({ thisMonth, today }: { thisMonth: string; today: string }) {
  const { t, lang } = useI18n();
  const [month, setMonth] = useState(thisMonth);
  const [view, setView] = useState<View>('fixed');
  const canFinance = useAccess()?.see.includes('finance') ?? false;
  const res = useRoute('GET /api/payroll/:month', { params: { month } });
  const company = useRoute('GET /api/company', {});
  const companyLayout = (company.state === 'ok' ? company.data.company.config?.payroll?.layout : undefined) ?? 'generic';
  const [picked, setLayout] = useState<Layout | null>(null);
  const layout = picked ?? companyLayout;
  // U7: next month too, so a correction decided after this month closed can be seen where it is paid.
  const months = [nextOf(thisMonth), ...Array.from({ length: 13 }, (_, i) => {
    let m = thisMonth;
    for (let k = 0; k < i; k++) m = prevOf(m);
    return m;
  })];
  return (
    <>
      <div className="rp-head">
        <Show res={res}>{(v) => <ScreenHead id="M8" title={t('d.pay.title')} sub={t('d.pay.sub', { month: monthName(month, lang), cutOff: fmtDate(v.month.cutOffOn, lang), payOn: fmtDate(v.month.payOn, lang) })} />}</Show>
        <div className="rp-filters">
          <Field label={t('d.pay.month')}>
            <select className="pd-select" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="payroll-month">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m, lang)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('d.b3.pay.layout')}>
            <select className="pd-select" value={layout} onChange={(e) => setLayout(e.target.value as Layout)} data-testid="payroll-layout">
              {LAYOUTS.map((x) => (
                <option key={x} value={x}>
                  {t(`d.pay.layout.${x}`)}
                </option>
              ))}
            </select>
          </Field>
          <FileButton route="GET /api/exports/payroll.xlsx" args={{ query: { month, layout, changesOnly: true } }} file={`payroll-changes-${layout}-${month}.xlsx`}>
            {t('d.pay.exportChanges')}
          </FileButton>
          <FileButton primary route="GET /api/exports/payroll.xlsx" args={{ query: { month, layout } }} file={`payroll-${layout}-${month}.xlsx`}>
            {t('d.b3.pay.exportAll')}
          </FileButton>
        </div>
      </div>
      {canFinance ? <FinanceTabs value="payroll" /> : null}
      <Show res={res}>{(v) => <MonthBody v={v} today={today} view={view} onView={setView} />}</Show>
    </>
  );
}

function CloseBox({ v, today }: { v: PayrollMonthView; today: string }) {
  const { t, lang } = useI18n();
  const me = useRoute('GET /api/me', {});
  const users = useRoute('GET /api/demo/users', {});
  const { run, busy, error } = useAction();
  const [asking, setAsking] = useState(false);
  const m = v.month;
  const next = monthName(nextOf(m.month), lang, { month: 'long' });
  if (m.status === 'closed') {
    const who = users.state === 'ok' ? (users.data.desk.find((d) => d.id === m.closedBy)?.name ?? m.closedBy) : m.closedBy;
    return (
      <p className="pd-k" role="status" data-testid="payroll-closed">
        🔒 {t('d.pay.closedNote', { date: fmtDate(m.closedAt ?? '', lang), name: who ?? '', next })}
      </p>
    );
  }
  const canClose = me.state === 'ok' && me.data.kind === 'desk' && ROLE_ACCESS[me.data.user.role]?.write.includes('payroll') === true;
  if (m.month > today.slice(0, 7)) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
      {!asking ? (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="pd-btn pri" disabled={!canClose || busy} onClick={() => setAsking(true)} data-testid="payroll-close">
            {t('d.pay.close', { month: monthName(m.month, lang, { month: 'long' }) })}
          </button>
          <span className="pd-k">{canClose ? t('d.pay.youClose') : t('d.pay.whoCloses')}</span>
        </span>
      ) : (
        <div className="pd-card" role="dialog" aria-label={t('d.pay.closeYes')} style={{ padding: 12, maxWidth: 560 }}>
          <p style={{ margin: '0 0 6px' }}>{t('d.pay.closeWhat', { n: v.totals.people, month: monthName(m.month, lang, { month: 'long' }), next })}</p>
          {today < m.cutOffOn ? <p className="pd-k" style={{ margin: '0 0 8px' }}>{t('d.pay.closeEarly', { date: fmtDate(m.cutOffOn, lang), next })}</p> : null}
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="pd-btn pri" disabled={busy} onClick={() => run('POST /api/payroll/:month/close', { params: { month: m.month } }).then(() => setAsking(false))} data-testid="payroll-close-yes">
              {t('d.pay.closeYes')}
            </button>
            <button type="button" className="pd-btn" onClick={() => setAsking(false)}>
              {t('d.pay.cancel')}
            </button>
          </span>
        </div>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </div>
  );
}

function MonthBody({ v, today, view, onView }: { v: PayrollMonthView; today: string; view: View; onView(v: View): void }) {
  const { t, lang } = useI18n();
  const prev = monthName(prevOf(v.month.month), lang, { month: 'short' });
  const delta = (a: number, b: number) => t('d.pay.vs', { delta: formatChf(a - b, lang, { sign: true }), month: prev });
  const fixed = v.changes.filter((c) => !DAY_KINDS.has(c.kind));
  const days = v.changes.filter((c) => DAY_KINDS.has(c.kind));
  const year = Number(v.month.month.slice(0, 4));
  // Modules (14 Dec): permits, days and subsidies are parking's, refunds travel expenses'; a tab of a switched-off module goes unless it holds lines.
  const mods = useModules();
  const tabs = [
    ...(mods.parking || fixed.length ? [{ id: 'fixed', label: t('d.pay.view.fixed'), count: fixed.length }] : []),
    ...(mods.parking || days.length ? [{ id: 'days', label: t('d.pay.view.days'), count: days.length }] : []),
    { id: 'corrections', label: t('d.pay.view.corrections'), count: v.corrections.length },
    // J3 (Cyprien 10 Dec): business travel refunds are paid here; the trips screen no longer "exports for payroll".
    ...(mods.travelExpense || v.travel?.length ? [{ id: 'travel', label: t('d.pay.view.travel'), count: v.travel?.length ?? 0 }] : []),
    { id: 'year', label: t('d.pay.view.year', { year }) },
  ];
  const shownView: View = tabs.some((x) => x.id === view) ? view : (tabs[0]!.id as View);
  return (
    <>
      <CloseBox v={v} today={today} />
      {/* N6: the people and corrections counts are the tabs' counts below; only the money stays on top. */}
      <div className="pd-stats">
        <Stat label={t('d.pay.deductions')} value={formatChf(v.totals.deductionsChf, lang)} sub={delta(v.totals.deductionsChf, v.totals.previousDeductionsChf)} />
        <Stat label={t('d.pay.allowances')} value={formatChf(v.totals.allowancesChf, lang)} sub={delta(v.totals.allowancesChf, v.totals.previousAllowancesChf)} />
      </div>
      <section className="pd-card" style={{ padding: 0 }}>
        <div className="rp-cardhead" style={{ padding: '14px 16px 6px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <Tabs
            size="s"
            label={t('d.pay.title')}
            value={shownView}
            onChange={(x) => onView(x as View)}
            items={tabs}
          />
          <span className="pd-k">{t(`d.pay.viewHint.${shownView}`)}</span>
        </div>
        {shownView === 'year' ? <YearTable year={year} /> : shownView === 'travel' ? <TravelTable rows={v.travel ?? []} /> : <ChangeTable rows={shownView === 'fixed' ? fixed : shownView === 'days' ? days : v.corrections} month={v.month.month} corrections={shownView === 'corrections'} />}
      </section>
      <p className="pd-k">{t('d.pay.signs')}</p>
    </>
  );
}

/** Tables review (TB6): every row of a payroll table is in reach: it scrolls in its card, only the rows in view drawn. */
const ROW_H = 47;

/** J3: the month's business travel refunds per person; each person opens their trips' refunds from the person page. */
function TravelTable({ rows }: { rows: PayrollTravelRow[] }) {
  const { t, lang } = useI18n();
  const view = useListView(rows, { text: (r) => [r.name, r.employeeId, r.wageCode], sortValue: (r, k) => (k === 'person' ? r.name : k === 'claims' ? r.claims : k === 'chf' ? r.chf : null) });
  if (!rows.length) return <p className="pd-k rp-pad">{t('d.pay.none')}</p>;
  const columns: Column<PayrollTravelRow>[] = [
    { key: 'person', sort: 'person', head: t('d.pay.col.person'), cell: (r) => <PersonLink id={r.employeeId} name={r.name} /> },
    { key: 'wage', head: t('d.pay.col.wage'), cell: (r) => (<>{r.wageCode ? <span className="pd-k">{r.wageCode} </span> : null}{t('d.pay.kind.travelRefund')}</>) },
    { key: 'claims', sort: 'claims', num: true, head: t('d.pay.col.claims'), cell: (r) => r.claims },
    { key: 'chf', sort: 'chf', num: true, head: t('d.pay.col.refund'), cell: (r) => <Chf v={r.chf} lang={lang} /> },
  ];
  return (
    <div data-testid="payroll-travel">
      <PayFilter value={view.q} onChange={view.setQ} n={view.kept.length} />
      <DataTable rows={view.kept} columns={columns} rowKey={(r) => r.employeeId} sort={view.sort} onSort={view.setSort} virtual={ROW_H} empty={t('d.tb.noMatch')} />
    </div>
  );
}

/** The search over a payroll table (name or person id) and how many rows it keeps. */
function PayFilter({ value, onChange, n, testId }: { value: string; onChange(v: string): void; n: number; testId?: string }) {
  const { t } = useI18n();
  return (
    <div className="rp-pad pd-row">
      <SearchBox value={value} onChange={onChange} placeholder={t('d.pay.filter')} {...(testId ? { testId } : {})} />
      <span className="pd-k">{t('d.tb.rows', { n })}</span>
    </div>
  );
}

function PersonLink({ id, name }: { id: string; name: string }) {
  return (
    <>
      <a className="dk-person-link" href={href('people', id)}>{name}</a> <span className="pd-k">{id}</span>
    </>
  );
}

function ChangeTable({ rows, month, corrections }: { rows: PayrollChange[]; month: string; corrections: boolean }) {
  const { t, lang } = useI18n();
  const view = useListView(rows, {
    text: (r) => [r.name, r.employeeId, r.wageCode, t(`d.pay.kind.${r.kind}`)],
    sortValue: (r, k) => (k === 'person' ? r.name : k === 'wage' ? t(`d.pay.kind.${r.kind}`) : k === 'for' ? r.correctionOf : k === 'prev' ? r.previousChf : k === 'chf' ? r.chf : null),
  });
  if (!rows.length) return <p className="pd-k rp-pad">{t('d.pay.none')}</p>;
  const prev = monthName(prevOf(month), lang, { month: 'short' });
  const cur = monthName(month, lang, { month: 'short' });
  const columns: Column<PayrollChange>[] = [
    { key: 'person', sort: 'person', head: t('d.pay.col.person'), cell: (r) => <PersonLink id={r.employeeId} name={r.name} /> },
    { key: 'wage', sort: 'wage', head: t('d.pay.col.wage'), cell: (r) => (<>{r.wageCode ? <span className="pd-k">{r.wageCode} </span> : null}{t(`d.pay.kind.${r.kind}`)}</>) },
    ...(corrections ? [{ key: 'for', sort: 'for', head: t('d.pay.col.for'), nowrap: true, cell: (r: PayrollChange) => monthName(r.correctionOf ?? '', lang, { month: 'short', year: 'numeric' }) }] : []),
    { key: 'prev', sort: 'prev', num: true, head: corrections ? t('d.pay.col.paidThen') : prev, cell: (r) => (r.previousChf ? <Chf v={r.previousChf} lang={lang} /> : '–') },
    { key: 'chf', sort: 'chf', num: true, head: corrections ? t('d.pay.col.correction') : cur, cell: (r) => (r.chf ? <Chf v={r.chf} lang={lang} /> : '–') },
    { key: 'why', head: t('d.pay.col.why'), cell: (r) => whyText(r.why, t, lang) },
  ];
  return (
    <div data-testid="payroll-changes">
      <PayFilter value={view.q} onChange={view.setQ} n={view.kept.length} />
      <DataTable rows={view.kept} columns={columns} rowKey={(r) => `${r.employeeId}|${r.kind}|${r.correctionOf ?? ''}`} sort={view.sort} onSort={view.setSort} virtual={ROW_H} empty={t('d.tb.noMatch')} />
    </div>
  );
}

/** U7: the year by kind, with plain headers (fees and amounts received apart; credits apart from subsidies). */
const YEAR_COLS: { id: string; kinds: PayrollYearRow['byKind'] extends Partial<Record<infer K, number>> ? K[] : never }[] = [
  { id: 'permit', kinds: ['permitFee'] },
  { id: 'days', kinds: ['occasionalFee', 'visitorCharge', 'fleetUsage'] },
  { id: 'credits', kinds: ['releaseCredit', 'closureCredit'] },
  { id: 'subsidies', kinds: ['ptSubsidy', 'bikeSubsidy', 'mobilityBudget'] },
  { id: 'travel', kinds: ['travelRefund'] },
];

/** The year columns of the company's modules (a column of a switched-off module stays when a row has an amount in it). */
function yearColsFor(mods: CompanyModules, rows: PayrollYearRow[]): typeof YEAR_COLS {
  return YEAR_COLS.filter((c) => c.kinds.some((k) => mods[LEDGER_MODULE[k]]) || rows.some((r) => c.kinds.some((k) => Math.abs(r.byKind[k] ?? 0) >= 0.005)));
}

function YearTable({ year }: { year: number }) {
  const res = useRoute('GET /api/payroll/year/:year', { params: { year: String(year) } });
  return <Show res={res}>{(rows) => <YearRows rows={rows} year={year} />}</Show>;
}

const sumOf = (r: PayrollYearRow, kinds: readonly string[]) => kinds.reduce((a, k) => a + (r.byKind[k as keyof PayrollYearRow['byKind']] ?? 0), 0);

function YearRows({ rows, year }: { rows: PayrollYearRow[]; year: number }) {
  const { t, lang } = useI18n();
  const mods = useModules();
  const [open, setOpen] = useState<PayrollYearRow | null>(null);
  const cols = yearColsFor(mods, rows);
  const view = useListView(rows, {
    text: (r) => [r.name, r.employeeId, r.costCentre],
    sortValue: (r, k) => (k === 'person' ? r.name : k === 'cc' ? r.costCentre : k === 'net' ? r.subsidiesChf - r.feesChf : sumOf(r, YEAR_COLS.find((c) => c.id === k)?.kinds ?? [])),
  });
  const columns: Column<PayrollYearRow>[] = [
    { key: 'person', sort: 'person', head: t('d.pay.col.person'), cell: (r) => <PersonLink id={r.employeeId} name={r.name} /> },
    { key: 'cc', sort: 'cc', head: t('d.b3.pay.cc'), cell: (r) => <span className="pd-k">{r.costCentre}</span> },
    ...cols.map((c): Column<PayrollYearRow> => ({ key: c.id, sort: c.id, num: true, head: t(`d.b3.pay.col.${c.id}`), cell: (r) => { const v = sumOf(r, c.kinds); return Math.abs(v) < 0.005 ? '–' : <Chf v={v} lang={lang} />; } })),
    { key: 'net', sort: 'net', num: true, head: t('d.pay.col.net'), cell: (r) => <Chf v={r.subsidiesChf - r.feesChf} lang={lang} /> },
    {
      key: 'act',
      head: '',
      nowrap: true,
      cell: (r) => (
        <button type="button" className="pd-btn pd-btn-s" onClick={() => setOpen(r)}>
          {t('d.pay.statement')}
        </button>
      ),
    },
  ];
  return (
    <div data-testid="payroll-year">
      <PayFilter value={view.q} onChange={view.setQ} n={view.kept.length} testId="payroll-year-filter" />
      {open ? <StatementCard id={open.employeeId} name={open.name} year={year} onClose={() => setOpen(null)} /> : null}
      <DataTable rows={view.kept} columns={columns} rowKey={(r) => r.employeeId} sort={view.sort} onSort={view.setSort} virtual={ROW_H} empty={t('d.tb.noMatch')} />
    </div>
  );
}

/** A person's statement (M10) as the desk sees it; the person page (P1) can mount it too. */
export function StatementCard({ id, name, year, onClose }: { id: string; name: string; year: number; onClose?: () => void }) {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/desk/people/:id/statement', { params: { id }, query: { year } });
  return (
    <section className="pd-card" style={{ margin: '0 16px 12px', padding: 12 }} data-testid="payroll-statement">
      <CardHead title={t('d.pay.st.title', { name, year })}>
        {onClose ? (
          <button type="button" className="pd-btn pd-btn-s" onClick={onClose}>
            ✕
          </button>
        ) : null}
      </CardHead>
      <Show res={res}>{(s) => <StatementBody s={s} lang={lang} t={t} />}</Show>
    </section>
  );
}

function StatementBody({ s, lang, t }: { s: Statement; lang: Lang; t: T }) {
  const { l } = useI18n();
  if (!s.months.length) return <p className="pd-k">{t('d.pay.st.none')}</p>;
  return (
    <>
      <p className="pd-k">{t('d.pay.st.total', { received: formatChf(s.totals.receivedChf, lang), paid: formatChf(s.totals.paidChf, lang) })}</p>
      <table className="pd-table">
        <tbody>
          {s.months.map((m) => [
            <tr key={m.month} className="rp-total">
              <td>
                {monthName(m.month, lang)} <span className="pd-k">· {m.status === 'open' ? t('d.pay.st.open') : t('d.pay.st.payOn', { date: fmtDate(m.payOn, lang) })}</span>
              </td>
              <td className="num">
                <Chf v={m.netChf} lang={lang} />
              </td>
            </tr>,
            ...m.lines.map((x, i) => (
              <tr key={`${m.month}-${i}`}>
                <td style={{ paddingLeft: 24 }}>{l(x.text)}</td>
                <td className="num">
                  <Chf v={x.chf} lang={lang} />
                </td>
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </>
  );
}
