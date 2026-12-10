/**
 * Requests list (Cyprien 10 Dec 2026, Q5-Q6): every request in one table, the register the request
 * page goes back to. State tabs (open, waiting on the desk or the employee, granted, refused,
 * closed, all), filters by offer, site, round, made by the desk, and a search. Day bookings are
 * hidden unless asked for: they read as days (the person's Days tab, Occupancy). The Dashboard
 * stays the to-do list.
 */
import { useState } from 'react';
import { REQUEST_LIST_STATES, type RequestListState, type RequestRow } from '@pareto/parking/contract';
import { DataTable, href, ScreenHead, Show, StatusChip, Tabs, useI18n, useRoute, type Column } from '@pareto/parking-ui';
import { useCompany } from '../lib/data.js';
import { fmtDate } from '../lib/format.js';

export function RequestsList() {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const [state, setState] = useState<RequestListState>('open');
  const [offerId, setOffer] = useState('');
  const [siteId, setSite] = useState('');
  const [roundId, setRound] = useState('');
  const [byDesk, setByDesk] = useState(false);
  const [days, setDays] = useState(false);
  const [q, setQ] = useState('');
  const res = useRoute('GET /api/desk/requests', {
    query: { state, ...(offerId ? { offerId } : {}), ...(siteId ? { siteId } : {}), ...(roundId ? { roundId } : {}), ...(byDesk ? { byDesk: true } : {}), ...(days ? { days: true } : {}), ...(q.trim() ? { q: q.trim() } : {}) },
  });
  const sites = company?.sites ?? [];

  const columns: Column<RequestRow>[] = [
    {
      key: 'id',
      head: t('d.rq.col.request'),
      nowrap: true,
      cell: (r) => (
        <>
          <a href={href('requests', r.id)} onClick={(e) => e.stopPropagation()}>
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
          <a href={href('people', r.employee.id)} style={{ fontWeight: 600 }} onClick={(e) => e.stopPropagation()}>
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
      cell: (r) => (r.from ? `${fmtDate(r.from, lang)}${r.to && r.to !== r.from ? ` – ${fmtDate(r.to, lang)}` : ''}${r.dayCount && r.dayCount > 1 ? ` (${r.dayCount})` : ''}` : ''),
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
      <ScreenHead id="A2l" title={t('d.rq.title')} sub={res.state === 'ok' ? t('d.gr.sub', { n: res.data.rows.length, total: res.data.total }) : undefined} />
      <Tabs
        label={t('d.gr.filter')}
        value={state}
        onChange={(x) => setState(x as RequestListState)}
        items={REQUEST_LIST_STATES.map((s) => ({ id: s, label: t(`d.rq.state.${s}`), ...(res.state === 'ok' ? { count: res.data.counts[s] } : {}) }))}
      />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }} data-testid="request-filters">
        <input className="dk-input" style={{ minWidth: 240 }} type="search" value={q} placeholder={t('d.rq.search')} aria-label={t('d.rq.search')} onChange={(e) => setQ(e.target.value)} />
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
          <select className="pd-select" value={siteId} aria-label={t('d.gr.allSites')} onChange={(e) => setSite(e.target.value)}>
            <option value="">{t('d.gr.allSites')}</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}
        <select className="pd-select" value={roundId} aria-label={t('d.rq.allRounds')} onChange={(e) => setRound(e.target.value)}>
          <option value="">{t('d.rq.allRounds')}</option>
          {res.state === 'ok'
            ? res.data.rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {l(r.name)}
                </option>
              ))
            : null}
        </select>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={byDesk} onChange={(e) => setByDesk(e.target.checked)} />
          {t('d.rq.byDesk')}
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={days} onChange={(e) => setDays(e.target.checked)} />
          {t('d.pp.req.days')}
        </label>
      </div>
      <section className="pd-card" style={{ padding: 0 }}>
        <Show res={res}>
          {(d) => (
            <>
              <DataTable
                rows={d.rows}
                columns={columns}
                rowKey={(r) => r.id}
                onRowClick={(r) => (location.hash = href('requests', r.id))}
                empty={<span style={{ display: 'block', padding: 16 }}>{t('d.rq.none')}</span>}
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
