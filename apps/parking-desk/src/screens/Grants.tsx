/**
 * Grants list (Cyprien 10 Dec 2026, G1): who has what. State chips with counts, filters by kind,
 * offer, site and car park, and a search on name, plate, grant or request id. A row opens the
 * grant page (#grants/<id>); the name opens the person. Day grants are under their own kind (G4).
 */
import { useState } from 'react';
import type { GrantState } from '@pareto/parking';
import { GRANT_LIST_KINDS, GRANT_LIST_STATES, type GrantListKind, type GrantListState, type GrantRow } from '@pareto/parking/contract';
import { DataTable, href, Money, ScreenHead, Show, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { useCompany } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';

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
  const [state, setState] = useState<GrantListState>('active');
  const [kind, setKind] = useState<GrantListKind>('all');
  const [offerId, setOffer] = useState('');
  const [siteId, setSite] = useState('');
  const [carParkId, setCarPark] = useState('');
  const [q, setQ] = useState('');
  const res = useRoute('GET /api/grants', {
    query: { state, kind, ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(carParkId ? { carParkId } : {}), ...(q.trim() ? { q: q.trim() } : {}) },
  });
  const sites = company?.sites ?? [];

  const columns: Column<GrantRow>[] = [
    {
      key: 'person',
      head: t('d.gr.col.person'),
      minWidth: 170,
      cell: (r) => (
        <>
          <a href={href('people', r.employee.id)} style={{ fontWeight: 600 }} onClick={(e) => e.stopPropagation()}>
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
          <a href={href('grants', r.id)} onClick={(e) => e.stopPropagation()}>
            {l(r.offer.name)}
          </a>
          {r.crewRole ? <span className="pd-k"> · {t(r.crewRole === 'driver' ? 'd.gr.driver' : 'd.gr.passenger')}</span> : null}
          <div className="pd-k pd-nw">{r.id}</div>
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
          {fmtDate(r.from, lang)} – {fmtDate(r.endedOn ?? r.to, lang)}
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
      <ScreenHead id="A14" title={t('d.gr.title')} sub={res.state === 'ok' ? t('d.gr.sub', { n: res.data.rows.length, total: res.data.total }) : undefined} />
      <Tabs
        label={t('d.gr.filter')}
        value={state}
        onChange={(x) => setState(x as GrantListState)}
        items={GRANT_LIST_STATES.map((s) => ({ id: s, label: t(`d.gr.state.${s}`), ...(res.state === 'ok' ? { count: res.data.counts[s] } : {}) }))}
      />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="grant-filters">
        <input className="dk-input" style={{ minWidth: 240 }} type="search" value={q} placeholder={t('d.gr.search')} aria-label={t('d.gr.search')} onChange={(e) => setQ(e.target.value)} />
        <select className="pd-select" value={kind} aria-label={t('d.gr.kind.all')} onChange={(e) => setKind(e.target.value as GrantListKind)}>
          {GRANT_LIST_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`d.gr.kind.${k}`)}
            </option>
          ))}
        </select>
        <select className="pd-select" value={offerId} aria-label={t('d.gr.allOffers')} onChange={(e) => setOffer(e.target.value)}>
          <option value="">{t('d.gr.allOffers')}</option>
          {res.state === 'ok'
            ? res.data.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {l(o.name)}
                </option>
              ))
            : null}
        </select>
        {sites.length > 1 ? (
          <select className="pd-select" value={siteId} aria-label={t('d.gr.allSites')} onChange={(e) => (setSite(e.target.value), setCarPark(''))}>
            <option value="">{t('d.gr.allSites')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
        <select className="pd-select" value={carParkId} aria-label={t('d.gr.allCarParks')} onChange={(e) => setCarPark(e.target.value)}>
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
      </div>
      <section className="pd-card" style={{ padding: 0 }}>
        <Show res={res}>
          {(d) => (
            <>
              <DataTable
                rows={d.rows}
                columns={columns}
                rowKey={(r) => r.id}
                onRowClick={(r) => (location.hash = href('grants', r.id))}
                empty={<span style={{ display: 'block', padding: 16 }}>{t('d.gr.none')}</span>}
                maxHeight={640}
              />
              {d.total > d.rows.length ? (
                <p className="pd-k" style={{ padding: '8px 12px', margin: 0 }}>
                  {t('d.gr.more', { n: d.total - d.rows.length })}
                </p>
              ) : null}
            </>
          )}
        </Show>
      </section>
    </>
  );
}
