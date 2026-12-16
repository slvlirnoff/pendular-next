/**
 * Requests list (Cyprien 10 Dec 2026, Q5-Q6): every request in one table, the register the request
 * page goes back to. State tabs (open, waiting on the desk or the employee, granted, refused,
 * closed, all), filters by offer, site, round, made by the desk, and a search. Day bookings are
 * hidden unless asked for: they read as days (the person's Days tab, Occupancy). The Dashboard
 * stays the to-do list.
 */
import { OFFER_CATEGORIES, REQUEST_LIST_STATES, type RequestListState, type RequestRow } from '@pareto/parking/contract';
import type { OfferCategory } from '@pareto/parking';
import { ClearFilters, DataTable, FilterBar, FilterChips, FilterMenu, href, ListCard, PAGE_SIZE, Pager, ScreenHead, SearchBox, Show, StatusChip, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { parseSort, REQUEST_SORT_KEYS, sortParam } from '@pareto/parking/contract';
import { ListExport } from '../components/ListExport.js';
import { useCompany } from '../lib/data.js';
import { fmtDate, fmtPeriod } from '../lib/format.js';
import { useHashQuery } from '../lib/hashQuery.js';

const PAGE = PAGE_SIZE;

/** JM task 2: `category` fixes the list to one category (the Operations screen shows it without its own head). */
export function RequestsList({ category, embedded = false }: { category?: OfferCategory; embedded?: boolean } = {}) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  // R5 (N-01): the filters live in the address, so back from a request finds them.
  const [f, setF] = useHashQuery({ state: 'open', offerId: '', siteId: '', roundId: '', byDesk: '', days: '', q: '', year: '', category: '', sort: '', page: '1' });
  const state = f.state as RequestListState;
  const { offerId, siteId, roundId, q, year } = f;
  const cat = (category ?? ((OFFER_CATEGORIES as string[]).includes(f.category) ? f.category : '')) as OfferCategory | '';
  const byDesk = f.byDesk === '1';
  const days = f.days === '1';
  const page = Math.max(1, Number(f.page) || 1);
  const set = (patch: Partial<typeof f>) => setF({ page: '1', ...patch });
  const sort = parseSort(f.sort, REQUEST_SORT_KEYS);
  const res = useRoute('GET /api/desk/requests', {
    query: { state, ...(cat ? { category: cat } : {}), ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(roundId ? { roundId } : {}), ...(byDesk ? { byDesk: true } : {}), ...(days ? { days: true } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(year ? { year: Number(year) } : {}), ...(f.sort ? { sort: f.sort } : {}), page, pageSize: PAGE },
  }, { keep: true });
  const sites = company?.sites ?? [];

  const columns: Column<RequestRow>[] = [
    {
      key: 'id',
      sort: 'id',
      head: t('d.rq.col.request'),
      nowrap: true,
      cell: (r) => (
        <>
          <a className="pd-idlink" href={href('requests', r.id)} onClick={(e) => e.stopPropagation()}>
            {r.id}
          </a>
          {r.hasNote ? <div className="pd-k">{t('d.note.title')}</div> : null}
        </>
      ),
    },
    {
      key: 'person',
      sort: 'person',
      head: t('d.gr.col.person'),
      minWidth: 160,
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
      key: 'offer',
      sort: 'offer',
      head: t('d.pp.req.what'),
      minWidth: 200,
      cell: (r) => (
        <>
          {r.kind === 'suspension' ? `${t('d.p9.leaveTitle')} · ` : r.kind === 'quotaIncrease' ? `${t('d.rq.kind.quotaIncrease')} · ` : ''}
          {l(r.offer.name)}
          {r.round ? <div className="pd-k">{l(r.round.name)}</div> : null}
        </>
      ),
    },
    {
      key: 'dates',
      sort: 'dates',
      head: t('d.gr.col.dates'),
      nowrap: true,
      // R5 (N-01): dates with their year.
      cell: (r) => (r.from ? `${fmtPeriod(r.from, r.to ?? r.from, lang)}${r.dayCount && r.dayCount > 1 ? ` (${r.dayCount})` : ''}` : ''),
    },
    {
      key: 'state',
      sort: 'status',
      head: t('d.gr.col.state'),
      minWidth: 150,
      cell: (r) => (
        <>
          <StatusChip status={r.status} label={t(`d.status.${r.status}`)} />
          {r.place ? <span className="pd-k"> · {t('d.person.place', { place: r.place })}</span> : null}
          {r.waitingOn ? <div className="pd-k">{t(r.waitingOn === 'desk' ? 'd.person.onDesk' : 'd.person.onEmployee')}</div> : null}
          {r.reasons.length ? <div className="pd-k">{r.reasons.map((x) => t(`d.reason.${x}`)).join(', ')}</div> : null}
          {r.late ? <div className="pd-k">{t('d.rq.late')}</div> : null}
        </>
      ),
    },
    {
      key: 'made',
      sort: 'createdAt',
      firstDir: 'desc',
      head: t('d.pp.req.made'),
      nowrap: true,
      cell: (r) => (
        <>
          {fmtDate(r.createdAt, lang, 1)}
          {r.byDesk ? <div className="pd-k">{t('d.pp.req.byDesk')}</div> : null}
        </>
      ),
    },
    {
      key: 'grant',
      head: t('d.gr.col.grant'),
      nowrap: true,
      cell: (r) =>
        r.grantIds.map((g, i) => (
          <span key={g}>
            {i ? ', ' : ''}
            <a href={href('grants', g)} onClick={(e) => e.stopPropagation()}>
              {g}
            </a>
          </span>
        )),
    },
  ];

  const exportView = [
    { key: 'id', label: t('d.rq.col.request') },
    { key: 'person', label: t('d.gr.col.person') },
    { key: 'offer', label: t('d.pp.req.what') },
    { key: 'from', label: t('d.tb.from') },
    { key: 'to', label: t('d.tb.to') },
    { key: 'status', label: t('d.gr.col.state') },
    { key: 'createdAt', label: t('d.tb.created') },
  ];
  const exportAll = [...exportView.slice(0, 2), { key: 'personId', label: t('d.tb.personId') }, { key: 'site', label: t('d.col.site') }, ...exportView.slice(2), { key: 'dayCount', label: t('d.tb.days') }, { key: 'carPark', label: t('d.gr.col.carPark') }, { key: 'round', label: t('d.tb.round') }, { key: 'place', label: t('d.tb.place') }, { key: 'decidedAt', label: t('d.tb.decided') }];
  const exportValues = Object.fromEntries((['draft', 'submitted', 'needsCheck', 'waitlisted', 'granted', 'refused', 'cancelled', 'expired'] as const).map((x) => [`status.${x}`, t(`d.status.${x}`)]));
  return (
    <>
      {embedded ? null : <ScreenHead id="A2l" title={t('d.rq.title')} sub={res.state === 'ok' ? t('d.gr.sub', { n: res.data.rows.length, total: res.data.total }) : '\u00a0'} />}
      <Tabs
        label={t('d.gr.filter')}
        value={state}
        onChange={(x) => set({ state: x })}
        items={REQUEST_LIST_STATES.map((s) => ({ id: s, label: t(`d.rq.state.${s}`), ...(res.state === 'ok' ? { count: res.data.counts[s] } : {}) }))}
      />
      <ListCard
        title={t(`d.rq.state.${state}`)}
        count={res.state === 'ok' ? res.data.total : undefined}
        busy={res.state !== 'ok' || !!res.stale}
        filters={
          <FilterBar
            end={
              <ListExport
                list="requests"
                file="requests"
                query={{ state, ...(cat ? { category: cat } : {}), offerId, siteId, roundId, byDesk: byDesk ? '1' : '', days: days ? '1' : '', q: q.trim(), year, sort: f.sort }}
                total={res.state === 'ok' ? res.data.total : 0}
                view={exportView}
                all={exportAll}
                values={exportValues}
              />
            }
          >
            <span className="pd-row" data-testid="request-filters">
              <SearchBox value={q} onChange={(x) => set({ q: x })} placeholder={t('d.rq.search')} />
              {category ? null : <FilterMenu label={t('d.tb.kind')} value={f.category} onChange={(x) => set({ category: x as string, offerId: '' })} options={OFFER_CATEGORIES.map((c) => ({ id: c, label: t(`d.cat.${c}`) }))} testId="category-filter" />}
              <FilterMenu label={t('d.pp.req.what')} value={offerId} onChange={(x) => set({ offerId: x as string })} options={res.state === 'ok' ? res.data.offers.map((o) => ({ id: o.id, label: l(o.name) })) : []} />
              {!company || sites.length > 1 ? <FilterMenu label={t('d.col.site')} value={siteId} onChange={(x) => set({ siteId: x as string })} options={sites.map((s) => ({ id: s.id, label: s.name }))} /> : null}
              <FilterMenu label={t('d.tb.round')} value={roundId} onChange={(x) => set({ roundId: x as string })} options={res.state === 'ok' ? res.data.rounds.map((r) => ({ id: r.id, label: l(r.name) })) : []} />
              <FilterMenu label={t('d.tb.year')} value={year} onChange={(x) => set({ year: x as string })} options={res.state === 'ok' ? res.data.years.map((y) => ({ id: String(y), label: String(y) })) : []} testId="year-filter" />
              <FilterChips
                label={t('d.gr.filter')}
                multi
                value={[...(byDesk ? ['byDesk'] : []), ...(days ? ['days'] : [])]}
                onChange={(next) => set({ byDesk: (next as string[]).includes('byDesk') ? '1' : '', days: (next as string[]).includes('days') ? '1' : '' })}
                items={[
                  { id: 'byDesk', label: t('d.rq.byDesk') },
                  { id: 'days', label: t('d.pp.req.days') },
                ]}
              />
              <ClearFilters show={!!(q || (!category && f.category) || offerId || siteId || roundId || year || byDesk || days)} onClear={() => set({ q: '', ...(category ? {} : { category: '' }), offerId: '', siteId: '', roundId: '', year: '', byDesk: '', days: '' })} />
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
                onRowClick={(r) => (location.hash = href('requests', r.id))}
                empty={t('d.rq.none')}
              />
              <Pager total={d.total} offset={d.offset} shown={d.rows.length} pageSize={d.pageSize ?? PAGE} onPage={(p) => setF({ page: String(p) })} />
            </>
          )}
        </Show>
      </ListCard>
    </>
  );
}
