/**
 * K4, A6b: every carpool crew with driver, plate, passengers and their answers, seats, spaces
 * freed and grace period. The desk sees every name (no aggregation, per Cyprien).
 */
import { useState } from 'react';
import type { CarpoolCrew } from '@pareto/parking';
import type { DeskCrewRow } from '@pareto/parking/contract';
import { DataTable, FilterBar, FilterChips, href, ListCard, ScreenHead, SearchBox, Show, SortedBy, useI18n, useListView, useRoute, type Column } from '@pareto/parking-ui';
import { ListExport } from '../components/ListExport.js';
import { CrewStatus, seatsOf } from '../components/CrewCard.js';
import { fmtDate } from '../lib/format.js';

const FILTERS = ['live', 'forming', 'active', 'grace', 'all'] as const;
type Filter = (typeof FILTERS)[number];

/** Pure: crews a filter keeps. "live" = everything but ended. Grace includes crews past it (standard price). */
export function filterCrews(rows: DeskCrewRow[], f: Filter): DeskCrewRow[] {
  const keep = (s: CarpoolCrew['status']) => (f === 'all' ? true : f === 'live' ? s !== 'ended' : f === 'grace' ? s === 'grace' || s === 'standardPrice' : s === f);
  return rows.filter((r) => keep(r.crew.status));
}

/** Pure: the counts at the top. */
export function crewTotals(rows: DeskCrewRow[]) {
  const live = rows.filter((r) => r.crew.status !== 'ended');
  return {
    live: live.length,
    forming: live.filter((r) => r.crew.status === 'forming').length,
    grace: live.filter((r) => r.crew.status === 'grace' || r.crew.status === 'standardPrice').length,
    riders: live.reduce((a, r) => a + seatsOf(r).confirmed, 0),
    invited: live.reduce((a, r) => a + seatsOf(r).invited, 0),
    freed: live.reduce((a, r) => a + r.spacesFreed, 0),
  };
}

export function Crews() {
  const { t } = useI18n();
  const res = useRoute('GET /api/desk/carpool/crews', {});
  return (
    <Show res={res}>
      {(rows) => {
        const n = crewTotals(rows);
        return (
          <>
            {/* N3: the counts live on the filter tabs; the line under the title keeps what they do not say. */}
            <ScreenHead id="A6b" title={t('d.k4.crews.title')} sub={t('d.b4.crews.sub', { riders: n.riders, invited: n.invited, freed: n.freed })} actions={<a href={href('insights')}>{t('d.k4.crews.toInsights')}</a>} />
            <CrewList rows={rows} />
            <p className="pd-k">{t('d.k4.crews.foot')}</p>
          </>
        );
      }}
    </Show>
  );
}

const STATUS_RANK: Record<CarpoolCrew['status'], number> = { forming: 0, active: 1, grace: 2, standardPrice: 3, ended: 4 };

/** Layout round 2 (M7) + tables review (TB5): the crews in a card: search, filter chips, sort, 50 a page, export. */
function CrewList({ rows }: { rows: DeskCrewRow[] }) {
  const { t, lang } = useI18n();
  const [f, setF] = useState<Filter>('live');
  const view = useListView(rows, {
    text: (r) => [r.driver.name, r.driver.id, r.crew.id, r.crew.plate, ...r.passengers.flatMap((p) => [p.name, p.id]), r.crew.permitRequestId],
    filter: (r) => filterCrews([r], f).length === 1,
    resetKey: f,
    sortValue: (r, k) => (k === 'driver' ? r.driver.name : k === 'seats' ? seatsOf(r).confirmed + seatsOf(r).invited : k === 'freed' ? r.spacesFreed : k === 'status' ? STATUS_RANK[r.crew.status] : k === 'since' ? r.crew.createdAt : null),
  });
  const columns: Column<DeskCrewRow>[] = [
    {
      key: 'driver',
      sort: 'driver',
      head: t('d.k4.crew.driver'),
      cell: (r) => (
        <>
          <a href={href('people', r.driver.id)} className="dk-strong">
            {r.driver.name}
          </a>
          <div className="pd-k">
            {r.crew.plate ? `${r.crew.plate} · ` : ''}
            {t('d.k4.crews.since', { date: fmtDate(r.crew.createdAt, lang) })}
          </div>
        </>
      ),
    },
    {
      key: 'passengers',
      head: t('d.k4.crew.passengers'),
      cell: (r) =>
        r.passengers.length ? (
          r.passengers.map((p) => (
            <div key={p.id}>
              <a href={href('people', p.id)}>{p.name}</a> <span className="pd-k">· {t(`d.k4.crew.p.${p.state}`)}</span>
            </div>
          ))
        ) : (
          <span className="pd-k">{t('d.k4.crew.noPassenger')}</span>
        ),
    },
    { key: 'seats', sort: 'seats', num: true, head: t('d.k4.crew.seats'), cell: (r) => `${seatsOf(r).confirmed + seatsOf(r).invited} / ${r.crew.seats}` },
    { key: 'freed', sort: 'freed', num: true, head: t('d.k4.crew.freed'), cell: (r) => r.spacesFreed },
    { key: 'status', sort: 'status', head: t('d.k4.crews.status'), cell: (r) => <CrewStatus crew={r.crew} /> },
    { key: 'permit', head: t('d.k4.crew.permit'), nowrap: true, cell: (r) => (r.crew.permitRequestId ? <a href={href('requests', r.crew.permitRequestId)}>{r.crew.permitRequestId}</a> : null) },
  ];
  const cols = [
    { key: 'crew.id', label: t('d.lay.id') },
    { key: 'driver.name', label: t('d.k4.crew.driver') },
    { key: 'driver.id', label: t('d.tb.personId') },
    { key: 'crew.plate', label: t('d.p8.col.plate') },
    { key: 'passengers', label: t('d.k4.crew.passengers') },
    { key: 'crew.seats', label: t('d.k4.crew.seats') },
    { key: 'spacesFreed', label: t('d.k4.crew.freed') },
    { key: 'crew.status', label: t('d.k4.crews.status') },
    { key: 'crew.createdAt', label: t('d.tb.created') },
    { key: 'crew.graceUntil', label: t('d.tb.graceUntil') },
    { key: 'crew.permitRequestId', label: t('d.k4.crew.permit') },
  ];
  const values = Object.fromEntries((['forming', 'active', 'grace', 'standardPrice', 'ended'] as const).map((x) => [`crew.status.${x}`, t(`d.tb.crew.${x}`)]));
  return (
    <ListCard
      title={t('d.k4.crews.title')}
      count={view.kept.length}
      footer={view.pager}
      note={<SortedBy sort={view.sort} columns={columns} />}
      filters={
        <FilterBar end={<ListExport list="crews" file="carpool-crews" query={{}} total={view.kept.length} view={cols} values={values} {...(view.kept.length < rows.length ? { ids: view.kept.map((r) => r.crew.id) } : {})} />}>
          <SearchBox value={view.q} onChange={view.setQ} placeholder={t('d.tb.search.crews')} testId="crew-search" />
          <FilterChips label={t('d.k4.crews.filter')} value={f} onChange={(x) => setF(x as Filter)} items={FILTERS.map((x) => ({ id: x, label: t(`d.k4.crews.f.${x}`), count: filterCrews(rows, x).length }))} />
        </FilterBar>
      }
    >
      <DataTable rows={view.rows} columns={columns} rowKey={(r) => r.crew.id} sort={view.sort} onSort={view.setSort} empty={t(view.q ? 'd.tb.noMatch' : 'd.k4.crews.none')} />
    </ListCard>
  );
}
