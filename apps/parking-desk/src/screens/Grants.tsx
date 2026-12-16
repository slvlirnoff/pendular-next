/**
 * Grants list (Cyprien 10 Dec 2026, G1): who has what. State chips with counts, filters by kind,
 * offer, site and car park, and a search on name, plate, grant or request id. A row opens the
 * grant page (#grants/<id>); the name opens the person. Day grants are under their own kind (G4).
 */
import type { GrantState } from '@pareto/parking';
import { GRANT_LIST_KINDS, GRANT_LIST_STATES, type GrantListKind, type GrantListState, type GrantRow } from '@pareto/parking/contract';
import { ClearFilters, DataTable, FilterBar, FilterMenu, href, ListCard, Money, PAGE_SIZE, Pager, ScreenHead, SearchBox, Show, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { GRANT_SORT_KEYS, parseSort, sortParam } from '@pareto/parking/contract';
import { ListExport } from '../components/ListExport.js';
import { useCompany } from '../lib/data.js';
import { fmtDate, fmtPeriod } from '../lib/format.js';
import { useHashQuery } from '../lib/hashQuery.js';

const PAGE = PAGE_SIZE;

/** The state pill's colours: ended greyed, suspended and starting in the signal tint. */
export function GrantStatePill({ state }: { state: GrantState }) {
  const { t } = useI18n();
  const style =
    state === 'active'
      ? { background: 'var(--accent-tint)', color: 'var(--accent-dark)' }
      : state === 'ended'
        ? { background: 'var(--bg-alt)', color: 'var(--text-subtle)' }
        : { background: 'var(--signal-tint)', color: 'var(--signal)' };
  return (
    <span className="pd-pill" style={style} data-testid="grant-state">
      {t(`d.gr.pill.${state}`)}
    </span>
  );
}

export function GrantsList() {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  // R5 (N-01): the filters live in the address, so back from a grant finds them.
  const [f, setF] = useHashQuery({ state: 'active', kind: 'all', offerId: '', siteId: '', carParkId: '', q: '', year: '', sort: '', page: '1' });
  const state = f.state as GrantListState;
  const kind = f.kind as GrantListKind;
  const { offerId, siteId, carParkId, q, year } = f;
  const page = Math.max(1, Number(f.page) || 1);
  const sort = parseSort(f.sort, GRANT_SORT_KEYS);
  const set = (patch: Partial<typeof f>) => setF({ page: '1', ...patch });
  const res = useRoute('GET /api/grants', {
    query: { state, kind, ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(carParkId ? { carParkId } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(year ? { year: Number(year) } : {}), ...(f.sort ? { sort: f.sort } : {}), page, pageSize: PAGE },
  }, { keep: true });
  const sites = company?.sites ?? [];

  const columns: Column<GrantRow>[] = [
    {
      key: 'id',
      sort: 'id',
      head: t('d.lay.id'),
      nowrap: true,
      cell: (r) => (
        <a className="pd-idlink" href={href('grants', r.id)} onClick={(e) => e.stopPropagation()}>
          {r.id}
        </a>
      ),
    },
    {
      key: 'person',
      sort: 'person',
      head: t('d.gr.col.person'),
      minWidth: 170,
      cell: (r) => (
        <>
          <a className="dk-person-link" href={href('people', r.employee.id)} onClick={(e) => e.stopPropagation()}>
            {r.employee.name}
          </a>
          {sites.length > 1 ? <div className="pd-k">{sites.find((s) => s.id === r.employee.siteId)?.name ?? r.employee.siteId}</div> : null}
        </>
      ),
    },
    {
      key: 'grant',
      sort: 'grant',
      head: t('d.gr.col.grant'),
      minWidth: 200,
      cell: (r) => (
        <>
          {l(r.offer.name)}
          {r.crewRole ? <span className="pd-k"> · {t(r.crewRole === 'driver' ? 'd.gr.driver' : 'd.gr.passenger')}</span> : null}
        </>
      ),
    },
    { key: 'carPark', sort: 'carPark', head: t('d.gr.col.carPark'), cell: (r) => r.carPark ?? '' },
    { key: 'plate', sort: 'plate', head: t('d.gr.col.plate'), nowrap: true, cell: (r) => r.plate ?? '' },
    {
      key: 'dates',
      sort: 'to',
      head: t('d.gr.col.dates'),
      nowrap: true,
      cell: (r) => (
        <>
          {fmtPeriod(r.from, r.endedOn ?? r.to, lang)}
          {r.reviewOn ? <div className="pd-k">{t('d.gr.due.review', { date: fmtDate(r.reviewOn, lang) })}</div> : null}
          {r.conditionBy ? <div className="pd-k">{t('d.gr.due.doc', { date: fmtDate(r.conditionBy, lang) })}</div> : null}
        </>
      ),
    },
    {
      key: 'state',
      sort: 'state',
      head: t('d.gr.col.state'),
      cell: (r) => (
        <>
          <GrantStatePill state={r.state} />
          {r.endReason && r.state === 'ended' ? <div className="pd-k">{t(`d.gr.end.${r.endReason}`)}</div> : null}
          {r.hasNote ? <div className="pd-k">{t('d.note.title')}</div> : null}
        </>
      ),
    },
    {
      key: 'price',
      sort: 'price',
      head: t('d.gr.col.price'),
      num: true,
      cell: (r) =>
        r.subsidyChf !== undefined ? (
          <Money chf={r.subsidyChf} lang={lang} per={r.subsidyPer ? t(`d.gr.unit.${r.subsidyPer}`) : undefined} />
        ) : r.priceChf !== undefined ? (
          r.priceChf === 0 ? t('d.gr.free') : <Money chf={r.priceChf} lang={lang} per={r.priceUnit && r.priceUnit !== 'free' ? t(`d.gr.unit.${r.priceUnit}`) : undefined} />
        ) : (
          ''
        ),
    },
  ];

  const exportView = [
    { key: 'id', label: t('d.lay.id') },
    { key: 'person', label: t('d.gr.col.person') },
    { key: 'grant', label: t('d.gr.col.grant') },
    { key: 'carPark', label: t('d.gr.col.carPark') },
    { key: 'plate', label: t('d.gr.col.plate') },
    { key: 'from', label: t('d.tb.from') },
    { key: 'to', label: t('d.tb.to') },
    { key: 'state', label: t('d.gr.col.state') },
    { key: 'price', label: t('d.gr.col.price') },
  ];
  const exportAll = [...exportView.slice(0, 2), { key: 'personId', label: t('d.tb.personId') }, { key: 'site', label: t('d.col.site') }, exportView[2]!, { key: 'kind', label: t('d.tb.kind') }, ...exportView.slice(3), { key: 'requestId', label: t('d.tb.request') }];
  const exportValues = Object.fromEntries([
    ...(['active', 'starting', 'suspended', 'ended'] as const).map((x) => [`state.${x}`, t(`d.gr.pill.${x}`)]),
    ...(['permit', 'subsidy', 'budget', 'carpoolPermit', 'days', 'visitor', 'quota'] as const).map((x) => [`kind.${x}`, t(`d.grant.${x}`)]),
  ]);
  return (
    <>
      <ScreenHead id="A14" title={t('d.gr.title')} sub={res.state === 'ok' ? t('d.gr.sub', { n: res.data.rows.length, total: res.data.total }) : '\u00a0'} />
      <Tabs
        label={t('d.gr.filter')}
        value={state}
        onChange={(x) => set({ state: x })}
        items={GRANT_LIST_STATES.map((s) => ({ id: s, label: t(`d.gr.state.${s}`), ...(res.state === 'ok' ? { count: res.data.counts[s] } : {}) }))}
      />
      <ListCard
        title={t(`d.gr.state.${state}`)}
        count={res.state === 'ok' ? res.data.total : undefined}
        busy={res.state !== 'ok' || !!res.stale}
        filters={
          <FilterBar
            end={
              <ListExport
                list="grants"
                file="attributions"
                query={{ state, kind, offerId, siteId, carParkId, q: q.trim(), year, sort: f.sort }}
                total={res.state === 'ok' ? res.data.total : 0}
                view={exportView}
                all={exportAll}
                values={exportValues}
              />
            }
          >
            <span className="pd-row" data-testid="grant-filters">
              <SearchBox value={q} onChange={(x) => set({ q: x })} placeholder={t('d.gr.search')} />
              <FilterMenu label={t('d.tb.kind')} value={kind === 'all' ? '' : kind} onChange={(x) => set({ kind: (x as string) || 'all' })} options={GRANT_LIST_KINDS.filter((k) => k !== 'all').map((k) => ({ id: k, label: t(`d.gr.kind.${k}`) }))} />
              <FilterMenu label={t('d.gr.col.grant')} value={offerId} onChange={(x) => set({ offerId: x as string })} options={res.state === 'ok' ? res.data.offers.map((o) => ({ id: o.id, label: l(o.name) })) : []} />
              {!company || sites.length > 1 ? <FilterMenu label={t('d.col.site')} value={siteId} onChange={(x) => set({ siteId: x as string, carParkId: '' })} options={sites.map((s) => ({ id: s.id, label: s.name }))} /> : null}
              <FilterMenu label={t('d.gr.col.carPark')} value={carParkId} onChange={(x) => set({ carParkId: x as string })} options={res.state === 'ok' ? res.data.carParks.filter((c) => !siteId || c.siteId === siteId).map((c) => ({ id: c.id, label: c.name })) : []} />
              <FilterMenu label={t('d.tb.year')} value={year} onChange={(x) => set({ year: x as string })} options={res.state === 'ok' ? res.data.years.map((y) => ({ id: String(y), label: String(y) })) : []} testId="year-filter" />
              <ClearFilters show={!!(q || kind !== 'all' || offerId || siteId || carParkId || year)} onClear={() => set({ q: '', kind: 'all', offerId: '', siteId: '', carParkId: '', year: '' })} />
            </span>
          </FilterBar>
        }
      >
        <Show res={res}>
          {(d) => (
            <>
              <DataTable
                rows={d.rows}
                columns={columns}
                rowKey={(r) => r.id}
                sort={sort}
                onSort={(x) => set({ sort: sortParam(x) ?? '' })}
                onRowClick={(r) => (location.hash = href('grants', r.id))}
                empty={t('d.gr.none')}
              />
              <Pager total={d.total} offset={d.offset} shown={d.rows.length} pageSize={d.pageSize ?? PAGE} onPage={(p) => setF({ page: String(p) })} />
            </>
          )}
        </Show>
      </ListCard>
    </>
  );
}
