/**
 * Requests list (Cyprien 10 Dec 2026, Q5-Q6): every request in one table, the register the request
 * page goes back to. State tabs (open, waiting on the desk or the employee, granted, refused,
 * closed, all), filters by offer, site, round, made by the desk, and a search. Day bookings are
 * hidden unless asked for: they read as days (the person's Days tab, Occupancy). The Dashboard
 * stays the to-do list.
 */
import { OFFER_CATEGORIES, REQUEST_LIST_STATES, type RequestListState, type RequestRow } from '@pareto/parking/contract';
import type { OfferCategory } from '@pareto/parking';
import { DataTable, FilterBar, href, ListCard, PAGE_SIZE, Pager, ScreenHead, Show, StatusChip, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { useCompany } from '../lib/data.js';
import { fmtDate, fmtPeriod } from '../lib/format.js';
import { useHashQuery } from '../lib/hashQuery.js';

const PAGE = PAGE_SIZE;

/** JM task 2: `category` fixes the list to one category (the Operations screen shows it without its own head). */
export function RequestsList({ category, embedded = false }: { category?: OfferCategory; embedded?: boolean } = {}) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  // R5 (N-01): the filters live in the address, so back from a request finds them.
  const [f, setF] = useHashQuery({ state: 'open', offerId: '', siteId: '', roundId: '', byDesk: '', days: '', q: '', year: '', category: '', page: '1' });
  const state = f.state as RequestListState;
  const { offerId, siteId, roundId, q, year } = f;
  const cat = (category ?? ((OFFER_CATEGORIES as string[]).includes(f.category) ? f.category : '')) as OfferCategory | '';
  const byDesk = f.byDesk === '1';
  const days = f.days === '1';
  const page = Math.max(1, Number(f.page) || 1);
  const set = (patch: Partial<typeof f>) => setF({ page: '1', ...patch });
  const res = useRoute('GET /api/desk/requests', {
    query: { state, ...(cat ? { category: cat } : {}), ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(roundId ? { roundId } : {}), ...(byDesk ? { byDesk: true } : {}), ...(days ? { days: true } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(year ? { year: Number(year) } : {}), limit: PAGE, ...(page > 1 ? { offset: (page - 1) * PAGE } : {}) },
  }, { keep: true });
  const sites = company?.sites ?? [];

  const columns: Column<RequestRow>[] = [
    {
      key: 'id',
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
      head: t('d.gr.col.dates'),
      nowrap: true,
      // R5 (N-01): dates with their year.
      cell: (r) => (r.from ? `${fmtPeriod(r.from, r.to ?? r.from, lang)}${r.dayCount && r.dayCount > 1 ? ` (${r.dayCount})` : ''}` : ''),
    },
    {
      key: 'state',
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
          <FilterBar>
            <span className="pd-row" data-testid="request-filters">
        <input className="dk-input dk-search-field" type="search" value={q} placeholder={t('d.rq.search')} aria-label={t('d.rq.search')} onChange={(e) => set({ q: e.target.value })} />
        {category ? null : (
          <select className="pd-select" value={f.category} aria-label={t('d.cat.all')} onChange={(e) => set({ category: e.target.value, offerId: '' })} data-testid="category-filter">
            <option value="">{t('d.cat.all')}</option>
            {OFFER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(`d.cat.${c}`)}
              </option>
            ))}
          </select>
        )}
        <select className="pd-select" value={offerId} aria-label={t('d.gr.allOffers')} onChange={(e) => set({ offerId: e.target.value })}>
          <option value="">{t('d.gr.allOffers')}</option>
          {res.state === 'ok'
            ? res.data.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {l(o.name)}
                </option>
              ))
            : null}
        </select>
        {!company || sites.length > 1 ? (
          <select className="pd-select" value={siteId} aria-label={t('d.gr.allSites')} onChange={(e) => set({ siteId: e.target.value })}>
            <option value="">{t('d.gr.allSites')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
        <select className="pd-select" value={roundId} aria-label={t('d.rq.allRounds')} onChange={(e) => set({ roundId: e.target.value })}>
          <option value="">{t('d.rq.allRounds')}</option>
          {res.state === 'ok'
            ? res.data.rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {l(r.name)}
                </option>
              ))
            : null}
        </select>
        <select className="pd-select" value={year} aria-label={t('d.r5.allYears')} onChange={(e) => set({ year: e.target.value })} data-testid="year-filter">
          <option value="">{t('d.r5.allYears')}</option>
          {res.state === 'ok'
            ? res.data.years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))
            : null}
        </select>
        <label className="pd-row">
          <input type="checkbox" checked={byDesk} onChange={(e) => set({ byDesk: e.target.checked ? '1' : '' })} />
          {t('d.rq.byDesk')}
        </label>
        <label className="pd-row">
          <input type="checkbox" checked={days} onChange={(e) => set({ days: e.target.checked ? '1' : '' })} />
          {t('d.pp.req.days')}
        </label>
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
                onRowClick={(r) => (location.hash = href('requests', r.id))}
                empty={t('d.rq.none')}
              />
              <Pager total={d.total} offset={d.offset} shown={d.rows.length} pageSize={PAGE} onPage={(p) => setF({ page: String(p) })} />
            </>
          )}
        </Show>
      </ListCard>
    </>
  );
}
