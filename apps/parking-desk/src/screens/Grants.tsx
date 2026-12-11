/**
 * Grants list (Cyprien 10 Dec 2026, G1): who has what. State chips with counts, filters by kind,
 * offer, site and car park, and a search on name, plate, grant or request id. A row opens the
 * grant page (#grants/<id>); the name opens the person. Day grants are under their own kind (G4).
 */
import type { GrantState } from '@pareto/parking';
import { GRANT_LIST_KINDS, GRANT_LIST_STATES, type GrantListKind, type GrantListState, type GrantRow } from '@pareto/parking/contract';
import { DataTable, FilterBar, href, ListCard, Money, PAGE_SIZE, Pager, ScreenHead, Show, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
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
  const [f, setF] = useHashQuery({ state: 'active', kind: 'all', offerId: '', siteId: '', carParkId: '', q: '', year: '', page: '1' });
  const state = f.state as GrantListState;
  const kind = f.kind as GrantListKind;
  const { offerId, siteId, carParkId, q, year } = f;
  const page = Math.max(1, Number(f.page) || 1);
  const set = (patch: Partial<typeof f>) => setF({ page: '1', ...patch });
  const res = useRoute('GET /api/grants', {
    query: { state, kind, ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(carParkId ? { carParkId } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(year ? { year: Number(year) } : {}), limit: PAGE, ...(page > 1 ? { offset: (page - 1) * PAGE } : {}) },
  }, { keep: true });
  const sites = company?.sites ?? [];

  const columns: Column<GrantRow>[] = [
    {
      key: 'id',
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
      head: t('d.gr.col.grant'),
      minWidth: 200,
      cell: (r) => (
        <>
          {l(r.offer.name)}
          {r.crewRole ? <span className="pd-k"> · {t(r.crewRole === 'driver' ? 'd.gr.driver' : 'd.gr.passenger')}</span> : null}
        </>
      ),
    },
    { key: 'carPark', head: t('d.gr.col.carPark'), cell: (r) => r.carPark ?? '' },
    { key: 'plate', head: t('d.gr.col.plate'), nowrap: true, cell: (r) => r.plate ?? '' },
    {
      key: 'dates',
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
          <FilterBar>
            <span className="pd-row" data-testid="grant-filters">
        <input className="dk-input dk-search-field" type="search" value={q} placeholder={t('d.gr.search')} aria-label={t('d.gr.search')} onChange={(e) => set({ q: e.target.value })} />
        <select className="pd-select" value={kind} aria-label={t('d.gr.kind.all')} onChange={(e) => set({ kind: e.target.value })}>
          {GRANT_LIST_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`d.gr.kind.${k}`)}
            </option>
          ))}
        </select>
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
          <select className="pd-select" value={siteId} aria-label={t('d.gr.allSites')} onChange={(e) => set({ siteId: e.target.value, carParkId: '' })}>
            <option value="">{t('d.gr.allSites')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
        <select className="pd-select" value={carParkId} aria-label={t('d.gr.allCarParks')} onChange={(e) => set({ carParkId: e.target.value })}>
          <option value="">{t('d.gr.allCarParks')}</option>
          {res.state === 'ok'
            ? res.data.carParks
                .filter((c) => !siteId || c.siteId === siteId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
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
                onRowClick={(r) => (location.hash = href('grants', r.id))}
                empty={t('d.gr.none')}
              />
              <Pager total={d.total} offset={d.offset} shown={d.rows.length} pageSize={PAGE} onPage={(p) => setF({ page: String(p) })} />
            </>
          )}
        </Show>
      </ListCard>
    </>
  );
}
