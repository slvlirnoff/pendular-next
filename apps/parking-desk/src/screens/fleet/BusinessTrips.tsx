/**
 * J1-J2 (A17, Cyprien 10 Dec): Business trips. A trip is the parent of its claims: one list of trips
 * (to decide, upcoming, travelled, all) and a trip page with the policy check, the options as shown,
 * the route and fares, every claim decided on its own (no bulk: the desk checks each ticket), the
 * pool vehicle the company paid, and the history. HR decides; the other roles read.
 */
import { useState, type ReactNode } from 'react';
import type { ClaimRowDesk, ListSort, TripDeskView, TripEvent, TripList, TripListRow, TripListView } from '@pareto/parking/contract';
import { fmtChf, type TextRef } from '@pareto/parking';
import { ClearFilters, Crumb, DataTable, FilterBar, FilterMenu, href, ListCard, ScreenHead, SearchBox, Show, SortedBy, Tabs, useApi, useI18n, useListView, useRoute, type T } from '@pareto/parking-ui';
import { ListExport } from '../../components/ListExport.js';
import { PersonName } from '../../components/InboxM5.js';
import { errorText } from '../../lib/errors.js';
import { tr } from '../../lib/task.js';
import { fmtDate } from '../../lib/format.js';
import { useCanWrite } from '../../lib/roles.js';
import { FileLink } from '../../components/FileLink.js';
import { Places } from './Places.js';

const chf = (x: number) => fmtChf(x, { decimals: 2 });
const VIEWS: TripListView[] = ['todo', 'upcoming', 'travelled', 'all'];
const monthText = (m: string, lang: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { timeZone: 'UTC', month: 'long', year: 'numeric' });
const timeText = (iso: string) => iso.slice(11, 16);

/** "Train", "Pool car", "Van": the chosen way, in words. */
function whatOf(t: T, r: Pick<TripListRow, 'mode' | 'categoryId' | 'recordedAfter'>): string {
  if (!r.mode) return t('d.bt.trip');
  return t(`d.tc.what.${r.mode === 'fleetCar' && r.categoryId === 'van' ? 'van' : r.mode}`);
}

/** An API text whose params may hold a word key (`kind`) or a month (`2026-12`). */
function trDeep(t: T, lang: string, x: TextRef | undefined): string {
  if (!x) return '';
  const params = Object.fromEntries(Object.entries(x.params ?? {}).map(([k, v]) => [k, typeof v === 'string' && /^travel\./.test(v) ? t(v) : typeof v === 'string' && /^\d{4}-\d{2}$/.test(v) ? monthText(v, lang) : v]));
  return tr(t, { ...x, params });
}

export function BusinessTrips({ rest }: { rest: string[] }) {
  const first = rest[0];
  if (first && first.startsWith('BT-')) return <TripPage id={first} />;
  if (first === 'places') return <PlacesPage />;
  // Older links: #travel/trips and #travel/claims were the two halves of "To decide".
  const view: TripListView = first === 'upcoming' || first === 'travelled' || first === 'all' ? first : 'todo';
  return <TripsList view={view} />;
}

/** Business trips › Places: the same head and tabs as the trip lists. */
function PlacesPage() {
  const { t } = useI18n();
  return (
    <>
      <ScreenHead id="A17" title={t('d.bt.title')} />
      <Tabs label={t('d.bt.title')} value="places" items={tabItems(t)} />
      <Places />
    </>
  );
}

/** The trip lists, then Places (Cyprien 13 Dec). */
function tabItems(t: T, counts?: Partial<Record<TripListView, number>>) {
  return [
    ...VIEWS.map((v) => ({ id: v, label: t(`d.bt.view.${v}`), href: href('travel', v), ...(counts?.[v] && (v === 'todo' || v === 'upcoming') ? { count: counts[v] } : {}) })),
    { id: 'places', label: t('d.pl.tab'), href: href('travel', 'places') },
  ];
}

function CheckPill({ r }: { r: Pick<TripListRow, 'check'> }) {
  const { t } = useI18n();
  const bg = r.check === 'approval' || r.check === 'refused' ? 'var(--signal-tint)' : r.check === 'reason' ? 'var(--accent-tint)' : r.check === 'approved' ? 'var(--ok-tint, var(--accent-tint))' : undefined;
  return (
    <span className="pd-pill" style={bg ? { background: bg } : undefined}>
      {t(`d.bt.check.${r.check}`)}
    </span>
  );
}

function HrHint() {
  const { t } = useI18n();
  const canWrite = useCanWrite('travel');
  return canWrite ? null : (
    <p className="pd-banner" role="note" style={{ margin: '8px 0' }}>
      {t('d.bt.hrDecides')}
    </p>
  );
}

function PayLine({ l }: { l: Pick<TripList, 'payMonth' | 'payrollClosesOn' | 'payOn'> }) {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  // R6 (N-14): on the cut-off day the file closes today, not on a date.
  if (l.payrollClosesOn && demoNow && demoNow.slice(0, 10) === l.payrollClosesOn) return <>{t('d.r6.bt.payslipToday', { month: monthText(l.payMonth, lang), payOn: l.payOn ? fmtDate(l.payOn, lang) : '' })}</>;
  return <>{t('d.bt.payslip', { month: monthText(l.payMonth, lang), payOn: l.payOn ? fmtDate(l.payOn, lang) : '', closes: l.payrollClosesOn ? fmtDate(l.payrollClosesOn, lang) : '–' })}</>;
}

function TripsList({ view }: { view: TripListView }) {
  const { t, lang } = useI18n();
  const { demoNow, client, refresh } = useApi();
  const canWrite = useCanWrite('travel');
  const [month, setMonth] = useState((demoNow ?? new Date().toISOString()).slice(0, 7));
  const [error, setError] = useState<string | null>(null);
  const res = useRoute('GET /api/travel/trips', { query: { view, month } }, { keep: true });
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    setMonth(new Date(Date.UTC(y, m - 1 + n, 15)).toISOString().slice(0, 7));
  };
  const approve = async (id: string) => {
    setError(null);
    try {
      await client.call('POST /api/travel/trips/:id/decide', { params: { id }, body: { action: 'approve' } });
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const open = (id: string) => {
    window.location.hash = href('travel', id);
  };
  return (
    <>
      <Show res={res}>
        {(l) => (
          <>
            <ScreenHead id="A17" title={t('d.bt.title')} sub={<PayLine l={l} />} />
            <HrHint />
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}>
              <Tabs label={t('d.bt.title')} value={view} items={tabItems(t, l.counts)} />
              {view === 'travelled' || view === 'all' ? (
                <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }} role="group" aria-label={t('d.tc.month')}>
                  <button type="button" className="pd-btn" onClick={() => shift(-1)} aria-label={t('d.tc.prev')}>
                    ‹
                  </button>
                  <strong style={{ minWidth: 120, textAlign: 'center' }}>{monthText(month, lang)}</strong>
                  <button type="button" className="pd-btn" onClick={() => shift(1)} aria-label={t('d.tc.next')}>
                    ›
                  </button>
                </span>
              ) : null}
            </div>
            {error ? (
              <p className="pd-error" role="alert">
                {error}
              </p>
            ) : null}
            <TripList rows={l.rows} query={{ view, month }} busy={res.state === 'ok' && !!res.stale}>
              {(rows, sort, setSort) => (
              <DataTable<TripListRow>
                rows={rows}
                rowKey={(r) => r.id}
                sort={sort}
                onSort={setSort}
                empty={t(view === 'todo' ? 'd.bt.noneTodo' : 'd.bt.none')}
                onRowClick={(r) => open(r.id)}
                actionsLabel={t('d.bt.actions')}
                actions={(r) => [
                  ...(canWrite && r.check === 'approval' && r.phase !== 'cancelled' ? [{ label: t('d.bt.approve'), onClick: () => void approve(r.id) }] : []),
                  ...(r.needsYou && canWrite ? [{ label: r.waiting ? t('d.bt.check') : t('d.bt.refuseOpen'), href: href('travel', r.id) }] : []),
                ]}
                columns={[
                  {
                    key: 'id',
                    sort: 'id',
                    head: t('d.lay.id'),
                    nowrap: true,
                    cell: (r) => (
                      <a className="pd-idlink" href={href('travel', r.id)} onClick={(e) => e.stopPropagation()}>
                        {r.id}
                      </a>
                    ),
                  },
                  { key: 'date', sort: 'date', firstDir: 'desc', head: t('d.bt.col.date'), nowrap: true, cell: (r) => fmtDate(r.date, lang) },
                  {
                    key: 'who',
                    sort: 'person',
                    head: t('d.bt.col.person'),
                    minWidth: 150,
                    cell: (r) => (
                      <>
                        <span onClick={(e) => e.stopPropagation()}>
                          <PersonName id={r.who.id} name={r.who.name} />
                        </span>
                        <div className="pd-k">{r.who.department}</div>
                      </>
                    ),
                  },
                  {
                    key: 'trip',
                    sort: 'to',
                    head: t('d.bt.col.trip'),
                    minWidth: 240,
                    cell: (r) => (
                      <>
                        {t('d.bt.tripTo', { what: whatOf(t, r), to: r.toLabel })}
                        {r.purpose ? <div className="pd-k">{r.purpose}</div> : null}
                      </>
                    ),
                  },
                  {
                    key: 'policy',
                    sort: 'check',
                    head: t('d.bt.col.policy'),
                    cell: (r) => (
                      <>
                        <CheckPill r={r} />
                        {r.reason ? <div className="pd-k">{t(`travel.reason.${r.reason.kind}`)}{r.reason.note ? ` “${r.reason.note}”` : ''}</div> : null}
                      </>
                    ),
                  },
                  {
                    key: 'cost',
                    sort: 'cost',
                    head: t('d.bt.col.cost'),
                    num: true,
                    cell: (r) => (
                      <>
                        {r.companyChf ? <div>{t('d.bt.company', { chf: chf(r.companyChf) })}</div> : null}
                        {r.refundChf ? <div>{t('d.bt.refund', { chf: chf(r.refundChf) })}</div> : null}
                        {!r.refundChf && r.expectedChf ? <div className="pd-k">{t('d.bt.expected', { chf: chf(r.expectedChf) })}</div> : null}
                        {!r.companyChf && !r.refundChf && !r.expectedChf ? '–' : null}
                      </>
                    ),
                  },
                  { key: 'state', sort: 'state', head: t('d.bt.col.state'), minWidth: 130, cell: (r) => <StateText r={r} /> },
                ]}
              />
              )}
            </TripList>
          </>
        )}
      </Show>
    </>
  );
}

const MODES = ['pt', 'fleetCar', 'ownCar', 'fleetBike', 'partner', 'video'] as const;
const CHECKS = ['inside', 'reason', 'approval', 'approved', 'refused'] as const;

/**
 * The trips in a list card (tables review, TB4): one search box (id, person, department, places,
 * purpose, cost centre), the way and policy filters, the column sort, 50 a page and the export.
 */
function TripList({ rows, query, busy, children }: { rows: TripListRow[]; query: { view: string; month: string }; busy: boolean; children(rows: TripListRow[], sort: ListSort | undefined, setSort: (s: ListSort | undefined) => void): ReactNode }) {
  const { t } = useI18n();
  const [mode, setMode] = useState('');
  const [check, setCheck] = useState('');
  const view = useListView(rows, {
    text: (r) => [r.id, r.who.name, r.who.id, r.who.department, r.fromLabel, r.toLabel, r.purpose, r.costCentre],
    filter: (r) => (!mode || r.mode === mode) && (!check || r.check === check),
    resetKey: `${mode}|${check}`,
    sortValue: (r, k) => (k === 'id' ? r.id : k === 'date' ? r.date : k === 'person' ? r.who.name : k === 'to' ? r.toLabel : k === 'check' ? CHECKS.indexOf(r.check) : k === 'cost' ? r.companyChf + r.refundChf || r.expectedChf || 0 : k === 'state' ? r.phase : null),
  });
  const cols = [
    { key: 'id', label: t('d.lay.id') },
    { key: 'date', label: t('d.bt.col.date') },
    { key: 'who.name', label: t('d.bt.col.person') },
    { key: 'who.id', label: t('d.tb.personId') },
    { key: 'who.department', label: t('d.col.department') },
    { key: 'mode', label: t('d.tb.mode') },
    { key: 'fromLabel', label: t('d.tb.from') },
    { key: 'toLabel', label: t('d.tb.to') },
    { key: 'purpose', label: t('d.tb.purpose') },
    { key: 'costCentre', label: t('d.tb.costCentre') },
    { key: 'check', label: t('d.bt.col.policy') },
    { key: 'companyChf', label: t('d.tb.companyChf') },
    { key: 'refundChf', label: t('d.tb.refundChf') },
    { key: 'phase', label: t('d.bt.col.state') },
  ];
  const values = {
    ...Object.fromEntries(MODES.map((m) => [`mode.${m}`, t(`d.tc.what.${m}`)])),
    ...Object.fromEntries(CHECKS.map((c) => [`check.${c}`, t(`d.bt.check.${c}`)])),
    ...Object.fromEntries((['planned', 'travelled', 'settled', 'cancelled'] as const).map((p) => [`phase.${p}`, t(`d.bt.phase.${p}`)])),
  };
  const count = (f: (r: TripListRow) => boolean) => rows.filter(f).length;
  return (
    <div data-testid="trip-list">
      <ListCard
        busy={busy}
        footer={view.pager}
        filters={
          <FilterBar end={<ListExport list="trips" file="business-trips" query={query} total={view.kept.length} view={cols} values={values} {...(view.kept.length < rows.length ? { ids: view.kept.map((r) => r.id) } : {})} />}>
            <SearchBox value={view.q} onChange={view.setQ} placeholder={t('d.tb.search.trips')} testId="trip-search" />
            <FilterMenu label={t('d.tb.mode')} value={mode} onChange={(x) => setMode(x as string)} options={MODES.map((m) => ({ id: m, label: t(`d.tc.what.${m}`), count: count((r) => r.mode === m && (!check || r.check === check)) }))} testId="trip-mode" />
            <FilterMenu label={t('d.bt.col.policy')} value={check} onChange={(x) => setCheck(x as string)} options={CHECKS.map((c) => ({ id: c, label: t(`d.bt.check.${c}`), count: count((r) => r.check === c && (!mode || r.mode === mode)) }))} testId="trip-check" />
            <ClearFilters show={!!(view.q || mode || check)} onClear={() => (view.setQ(''), setMode(''), setCheck(''))} />
          </FilterBar>
        }
      >
        {children(view.rows, view.sort, view.setSort)}
      </ListCard>
    </div>
  );
}

function StateText({ r }: { r: TripListRow }) {
  const { t } = useI18n();
  if (r.check === 'approval' && r.phase !== 'cancelled') return <span style={{ color: 'var(--signal)' }}>{t('d.bt.decide')}</span>;
  if (r.waiting) return <span style={{ color: 'var(--signal)' }}>{t('d.bt.waiting', { n: r.waiting })}</span>;
  return <>{t(`d.bt.phase.${r.phase}`)}</>;
}

// ---------------------------------------------------------------------------------------------
// J2: one trip
// ---------------------------------------------------------------------------------------------

function TripPage({ id }: { id: string }) {
  const res = useRoute('GET /api/travel/trips/:id', { params: { id } });
  return <Show res={res}>{(v) => <TripBody v={v} />}</Show>;
}

function TripBody({ v }: { v: TripDeskView }) {
  const { t, lang } = useI18n();
  const r = v.row;
  const trip = v.trip;
  return (
    <>
      <ScreenHead
        id="A17"
        crumb={<Crumb items={[{ label: t('d.bt.title'), href: href('travel') }, { label: trip.id }]} />}
        title={t('d.bt.tripTo', { what: whatOf(t, r), to: r.toLabel })}
        status={<span className="pd-pill">{t(`d.bt.phase.${r.phase}`)}</span>}
        sub={
          <>
            {fmtDate(r.date, lang)}
            {trip.returnAt ? ` · ${t('d.bt.back', { time: trip.returnAt })}` : ''} · <PersonName id={r.who.id} name={r.who.name} />, {r.who.department} · {r.costCentre}
            {r.purpose ? ` · ${t('d.bt.purpose', { p: r.purpose })}` : ''}
          </>
        }
      />
      <HrHint />
      <div className="dk-bt-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14, alignItems: 'start', marginTop: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <PolicyCard v={v} />
          {v.budget ? <RouteCard v={v} /> : null}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <CostsCard v={v} />
          <HistoryCard events={v.history} />
        </div>
      </div>
    </>
  );
}

function PolicyCard({ v }: { v: TripDeskView }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const canWrite = useCanWrite('travel');
  const [why, setWhy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const r = v.row;
  const decide = async (action: 'approve' | 'refuse') => {
    setBusy(true);
    setError(null);
    try {
      await client.call('POST /api/travel/trips/:id/decide', { params: { id: v.trip.id }, body: { action, ...(action === 'refuse' ? { note: why.trim() } : {}) } });
      setWhy('');
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const decided = v.trip.approvalDecision;
  return (
    <section className="pd-card" aria-labelledby="bt-policy">
      <h2 id="bt-policy" style={{ margin: '0 0 6px', fontSize: 15, display: 'flex', gap: 8, alignItems: 'center' }}>
        {t('d.bt.policy')} <CheckPill r={r} />
      </h2>
      {v.trip.recordedAfter ? <p className="pd-k">{t('d.bt.recordedText')}</p> : null}
      {r.rule ? <div>{tr(t, r.rule)}</div> : null}
      {r.reason ? (
        <div className="pd-k">
          {t('d.tc.reasonKind', { kind: t(`travel.reason.${r.reason.kind}`) })}
          {r.reason.note ? ` “${r.reason.note}”` : ''}
        </div>
      ) : null}
      {decided ? (
        <p className="pd-k" style={{ margin: '6px 0 0' }}>
          {t(v.trip.approval === 'refused' ? 'd.bt.refusedBy' : 'd.bt.approvedBy', { name: v.approvalBy ?? '', date: fmtDate(decided.at.slice(0, 10), lang) })}
          {decided.note ? ` “${decided.note}”` : ''}
        </p>
      ) : null}
      {canWrite && (v.can.approve || v.can.refuse) ? (
        <div className="dk-followup">
          <label className="dk-field" style={{ flex: 1, minWidth: 200 }}>
            <span className="pd-k">{t('d.tc.refusePh')}</span>
            <input className="dk-input" value={why} onChange={(e) => setWhy(e.target.value)} />
          </label>
          <span className="dk-followup-btns">
            <button type="button" className="pd-btn" disabled={busy || !why.trim() || !v.can.refuse} onClick={() => void decide('refuse')}>
              {t('d.tc.refuse')}
            </button>
            {v.can.approve ? (
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => void decide('approve')}>
                {t('d.bt.approve')}
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      {error ? (
        <p className="pd-error" role="alert">
          {error}
        </p>
      ) : null}
      {v.trip.options.length ? (
        <div style={{ overflowX: 'auto', marginTop: 10 }}>
          <table className="pd-table" data-testid="trip-options">
            <caption className="pd-k" style={{ textAlign: 'left', captionSide: 'top' }}>
              {t('d.bt.options')}
            </caption>
            <thead>
              <tr>
                <th>{t('d.bt.col.option')}</th>
                <th className="num">{t('d.bt.col.time')}</th>
                <th className="num">{t('d.bt.col.chf')}</th>
                <th className="num">{t('d.bt.col.co2')}</th>
                <th>{t('d.bt.col.verdict')}</th>
              </tr>
            </thead>
            <tbody>
              {v.trip.options.map((o) => {
                const on = o.id === v.chosen?.id;
                return (
                  <tr key={o.id} style={on ? { background: 'var(--accent-tint)' } : undefined}>
                    <td>
                      {tr(t, o.label)}
                      {on ? <b> · {t('d.bt.chosen')}</b> : null}
                    </td>
                    <td className="num pd-nw">{o.mode === 'video' ? '–' : t('d.bt.min', { n: o.durationMin })}</td>
                    <td className="num pd-nw">{o.mode === 'video' || o.mode === 'partner' ? '–' : chf(o.costChf)}</td>
                    <td className="num pd-nw">{o.co2Kg.toFixed(1)}</td>
                    <td className="pd-k">{tr(t, o.verdict.text)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function RouteCard({ v }: { v: TripDeskView }) {
  const { t } = useI18n();
  const ref = v.budget!.reference;
  return (
    <section className="pd-card" aria-labelledby="bt-route">
      <h2 id="bt-route" style={{ margin: '0 0 6px', fontSize: 15 }}>
        {t('d.bt.route')}
      </h2>
      {ref.ways.map((w) => (
        <div key={w.label} style={{ marginTop: 6 }}>
          <div className="pd-k">{t(`d.bt.way.${w.label}`)}</div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {w.legs.map((l, i) => (
              <li key={i} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '4px 0', borderBottom: '1px dashed var(--border)' }}>
                {l.line ? <span className="pd-pill" style={{ minWidth: 36, textAlign: 'center', fontWeight: 700 }}>{l.line}</span> : null}
                <span style={{ flex: 1 }}>
                  {l.from} → {l.to}
                </span>
                <span className="pd-nw">{l.covered ? <span className="pd-k">{t('d.bt.covered', { by: l.coveredBy ?? '' })}</span> : chf(l.chf)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="pd-k" style={{ margin: '8px 0 0' }}>
        {tr(t, ref.basisText)}
      </p>
    </section>
  );
}

function CostsCard({ v }: { v: TripDeskView }) {
  const { t } = useI18n();
  const b = v.budget;
  const first = v.row.who.name.split(' ')[0] ?? v.row.who.name;
  return (
    <section className="pd-card" aria-labelledby="bt-costs" data-testid="trip-costs">
      <h2 id="bt-costs" style={{ margin: '0 0 6px', fontSize: 15 }}>
        {t('d.bt.costs')}
      </h2>
      {b ? (
        <>
          <div className="pd-k">{t('d.bt.budget', { full: chf(b.reference.fullChf), covered: chf(b.reference.coveredChf), refundable: chf(b.reference.refundableChf), left: chf(b.leftChf) })}</div>
          <div aria-hidden="true" style={{ height: 8, borderRadius: 4, background: 'var(--surface-2, #eef0f3)', overflow: 'hidden', margin: '6px 0 4px' }}>
            <div style={{ height: '100%', width: `${b.reference.refundableChf ? Math.min(100, (b.usedChf / b.reference.refundableChf) * 100) : 0}%`, background: 'var(--accent)' }} />
          </div>
        </>
      ) : null}
      {v.claims.map((c) => (
        <ClaimLine key={c.claim.id} r={c} first={first} />
      ))}
      {!v.claims.length && !v.expected && !v.booking ? <p className="pd-k">{t('d.bt.noClaims')}</p> : null}
      {v.expected ? (
        <div style={{ borderTop: '1px solid var(--border)', padding: '10px 0' }}>
          <b>{t(`d.bt.kind.${v.expected.kind}`)}</b> <span className="pd-k">· {t('d.bt.notSent', { chf: chf(v.expected.chf) })}</span>
        </div>
      ) : null}
      {v.booking ? (
        <div style={{ borderTop: '1px solid var(--border)', padding: '10px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <b>{t('d.bt.vehicle')}</b>
            <span className="pd-k">
              <a href={href('fleet-vehicles')}>{v.booking.vehicleName}</a>
              {v.booking.plate ? ` · ${v.booking.plate}` : ''}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginTop: 6 }}>
            <div>
              <div className="pd-k">{t('d.bt.booking')}</div>
              {timeText(v.booking.from)}–{timeText(v.booking.to)} · {t(`d.bt.bookingStatus.${v.booking.status}`)}
            </div>
            <div>
              <div className="pd-k">{t('d.bt.internal')}</div>
              {v.booking.km !== undefined ? t('d.bt.km', { km: v.booking.km, rate: v.booking.perKmChf.toFixed(2) }) : '–'}
              {v.booking.estimate ? <div className="pd-k">{t('d.bt.estimate')}</div> : null}
            </div>
            <div>
              <div className="pd-k">{t('d.bt.col.cost')}</div>
              <b className="pd-nw">{chf(v.booking.chf)}</b>
            </div>
          </div>
        </div>
      ) : null}
      <p className="pd-k" style={{ borderTop: '1px solid var(--border)', padding: '10px 0 0', margin: 0 }}>
        {t('d.bt.total', { company: chf(v.row.companyChf), refund: chf(v.row.refundChf) })}
        {v.row.waiting ? ` · ${t('d.bt.waiting', { n: v.row.waiting })}` : ''}
      </p>
    </section>
  );
}

/** One claim of the trip, decided on its own: the receipt beside the Paths price, why it stopped, the decision. */
function ClaimLine({ r, first }: { r: ClaimRowDesk; first: string }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const canWrite = useCanWrite('travel');
  const [mode, setMode] = useState<null | 'ask' | 'refuse' | 'amount'>(null);
  const [text, setText] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = r.claim;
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
  const waiting = c.status === 'sent';
  return (
    <div style={{ borderTop: '1px solid var(--border)', padding: '10px 0' }} data-testid="trip-claim" aria-label={`${t(`d.bt.kind.${c.kind}`)} ${c.id}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <b>
          {t(`d.bt.kind.${c.kind}`)} · {t('d.bt.paidBy', { name: first })}
          {c.questions?.length && waiting ? (
            <span className="pd-pill" style={{ marginLeft: 6, background: c.questions.at(-1)!.answer ? 'var(--signal-tint)' : 'var(--accent-tint)' }}>
              {t(c.questions.at(-1)!.answer ? 'd.fx.tc.answered' : 'd.tc.asked')}
            </span>
          ) : null}
        </b>
        <span className="pd-k">
          {c.id}
          {r.receiptUrl ? (
            <>
              {' · '}
              <FileLink url={r.receiptUrl}>{t('d.tc.openReceipt')}</FileLink>
            </>
          ) : (
            ` · ${t('d.tc.noReceipt')}`
          )}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginTop: 6 }}>
        <div>
          <div className="pd-k">{t('d.tc.claimed')}</div>
          <span className="pd-nw">{chf(c.claimedChf)}</span>
          {c.receiptClass ? <div className="pd-k">{t('d.tc.classOnTicket', { cls: c.receiptClass })}</div> : null}
          {c.kind === 'kmAllowance' && c.km ? <div className="pd-k">{r.refundReferenceChf === undefined ? t('d.tc.kmTyped', { km: c.km }) : `${c.km} km`}</div> : null}
          {c.note ? <div className="pd-k">“{c.note}”</div> : null}
        </div>
        <div>
          <div className="pd-k">{t('d.tc.reference')}</div>
          {r.refundReferenceChf !== undefined ? <span className="pd-nw">{chf(r.refundReferenceChf)}</span> : <span className="pd-k">{t('d.tc.noRef')}</span>}
        </div>
        <div>
          <div className="pd-k">{waiting ? t('d.tc.why') : t('d.tc.colState')}</div>
          {waiting ? (
            r.why.map((w, i) => (
              <div key={i} style={{ color: 'var(--signal)' }}>
                {tr(t, w)}
              </div>
            ))
          ) : c.status === 'refused' ? (
            <span>{t('d.bt.claimRefused', { note: c.decision?.note ?? '' })}</span>
          ) : (
            <span>
              {t(c.status === 'paid' ? 'd.bt.claimPaid' : 'd.bt.claimApproved', { chf: chf(c.approvedChf ?? 0), month: c.payrollMonth ? monthText(c.payrollMonth, lang) : '' })}
              {c.autoApproved ? <span className="pd-k"> · {t('d.tc.auto')}</span> : null}
              {c.coveredByPass ? <span className="pd-k"> · {t('d.tc.covered')}</span> : null}
            </span>
          )}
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
                  ) : null}
                </div>
              ) : (
                <div>{t('d.fx.tc.noAnswer')}</div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {canWrite && waiting ? (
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
            <button type="button" className="pd-btn pri" disabled={busy || !amount || !(Number(amount.replace(',', '.')) >= 0)} onClick={() => void decide({ action: 'refundAmount', chf: Number(amount.replace(',', '.')) })}>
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
    </div>
  );
}

function HistoryCard({ events }: { events: TripEvent[] }) {
  const { t, lang } = useI18n();
  return (
    <section className="pd-card" aria-labelledby="bt-history">
      <h2 id="bt-history" style={{ margin: '0 0 6px', fontSize: 15 }}>
        {t('d.bt.history')}
      </h2>
      <ol style={{ margin: 0, paddingLeft: 18 }} data-testid="trip-history">
        {events.map((e, i) => (
          <li key={i} style={{ padding: '2px 0' }}>
            <span className="pd-k pd-nw">{fmtDate(e.at.slice(0, 10), lang)} </span>
            {trDeep(t, lang, e.text)}
            {e.by ? <span className="pd-k"> · {t('d.bt.by', { name: e.by })}</span> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
