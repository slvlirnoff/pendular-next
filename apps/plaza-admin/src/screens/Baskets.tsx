import { useApi, qs } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, day, dateTime, zoneName } from '../format.js';
import { href } from '../router.js';
import type { Ev, Item, List, Traveller } from '../types.js';
import { Badge, Card, Chips, DateRange, ErrorBox, ExportMenu, FilterBar, Kpi, Kpis, Loading, ScreenHead, SearchBox, Select, Status } from '../kit/Kit.js';
import { Funnel, HBars, SERIES } from '../kit/Charts.js';
import { DataTable, Pager } from '../kit/Table.js';
import { Timeline } from '../kit/Timeline.js';
import { useFilters } from './common.js';

interface Stats {
  funnel: { created: number; checkout: number; paid: number; abandoned: number; expired: number; open: number; extended: number };
  bySource: { source: string; created: number; checkout: number; paid: number }[];
  mix: { mix: string; n: number }[];
  avgValue: number;
  avgItems: number;
  topRoutes: { from_name: string; to_name: string; kind: string; n: number; paid: number }[];
}
interface Row { id: string; created_at: string; status: string; source: string; partner_site: string | null; customer: string | null; customer_id: string | null; value: number; kinds: string | null; last_step: string | null; order_id: string | null; extended_count: number }

const MIX_COLOR: Record<string, string> = { combined: 'var(--slate)', train: SERIES.train, ondemand: SERIES.ondemand, pass: SERIES.pass };

export function Baskets({ query }: { query: Record<string, string> }) {
  const { t } = useI18n();
  const f = useFilters(query, { days: 30 });
  const stats = useApi<Stats>(`/baskets/stats${qs({ from: f.from, to: f.to })}`);
  const params = { from: f.from, to: f.to, status: query.status, source: query.source, q: query.q };
  const list = useApi<List<Row>>(`/baskets${qs({ ...params, page: f.page })}`);
  const s = stats.data;
  return (
    <>
      <ScreenHead title={t('nav.baskets')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
      {stats.error && <ErrorBox error={stats.error} retry={stats.reload} />}
      {!s ? <Loading /> : (
        <>
          <Kpis>
            <Kpi label={t('bk.created')} value={int(s.funnel.created)} />
            <Kpi label={t('bk.paid')} value={int(s.funnel.paid)} detail={s.funnel.created ? `${Math.round((s.funnel.paid / s.funnel.created) * 100)} %` : ''} />
            <Kpi label={t('bk.avgValue')} value={chf(s.avgValue)} />
            <Kpi label={t('bk.avgItems')} value={s.avgItems.toLocaleString('de-CH', { maximumFractionDigits: 1 })} />
            <Kpi label={t('bk.extended')} value={int(s.funnel.extended)} />
          </Kpis>
          <div className="grid-2">
            <Card title={t('bk.funnel')}>
              <Funnel steps={[{ label: t('bk.created'), value: s.funnel.created }, { label: t('bk.checkout'), value: s.funnel.checkout }, { label: t('bk.paid'), value: s.funnel.paid }]} fmt={int} dropLabel={(p) => t('bk.drop', { pct: p })} />
              <div className="row subtle">
                <span>{t('bk.lost')}:</span>
                <button className="linkbtn" onClick={() => f.set({ status: 'abandoned' })}>{t('bk.abandoned')} {int(s.funnel.abandoned)}</button>·
                <button className="linkbtn" onClick={() => f.set({ status: 'expired' })}>{t('bk.expired')} {int(s.funnel.expired)}</button>·
                <button className="linkbtn" onClick={() => f.set({ status: 'open' })}>{t('bk.open')} {int(s.funnel.open)}</button>
              </div>
            </Card>
            <Card title={t('bk.bySource')}>
              <HBars rows={s.bySource.map((x) => ({ label: t(`source.${x.source}`), value: x.created, detail: `${t('bk.conv')} ${x.created ? Math.round((x.paid / x.created) * 100) : 0} %` }))} fmt={int} />
            </Card>
            <Card title={t('bk.mix')}>
              <HBars rows={s.mix.map((x) => ({ label: t(`bk.mix.${x.mix}`), value: x.n, color: MIX_COLOR[x.mix] }))} fmt={int} />
            </Card>
            <Card title={t('bk.topRoutes')}>
              <HBars rows={s.topRoutes.map((x) => ({ label: `${x.from_name} → ${x.to_name}`, value: x.n, detail: `${t(`kind.${x.kind}`)} · ${t('bk.conv')} ${x.paid}`, color: SERIES[x.kind as 'train'] }))} fmt={int} />
            </Card>
          </div>
        </>
      )}
      <Card title={t('bk.list')} count={list.data ? int(list.data.total) : undefined} flush actions={<ExportMenu path="/baskets" params={params} />}>
        <div className="pad">
          <FilterBar>
            <SearchBox value={query.q ?? ''} onChange={(v) => f.set({ q: v })} />
            <Chips value={query.status ?? ''} onChange={(v) => f.set({ status: v })} options={['paid', 'checkout', 'open', 'abandoned', 'expired'].map((x) => ({ value: x, label: t(`bstatus.${x}`) }))} />
            <Select label={t('col.source')} value={query.source ?? ''} onChange={(v) => f.set({ source: v })} options={['paths_deeplink', 'catalogue', 'embed'].map((x) => ({ value: x, label: t(`source.${x}`) }))} />
          </FilterBar>
        </div>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        <DataTable
          busy={list.busy}
          rows={list.data?.rows ?? []}
          rowKey={(r) => r.id}
          cols={[
            { key: 'id', label: t('col.id'), id: true, render: (r) => <a href={href('baskets', r.id)}>{r.id}</a> },
            { key: 'created', label: t('col.created'), render: (r) => <span className="num">{dateTime(r.created_at)}</span> },
            { key: 'status', label: t('col.status'), render: (r) => <Status group="bstatus" value={r.status} /> },
            { key: 'source', label: t('col.source'), render: (r) => <>{t(`source.${r.source}`)}{r.partner_site && <><br /><span className="subtle">{r.partner_site}</span></>}</> },
            { key: 'customer', label: t('col.customer'), render: (r) => (r.customer_id ? <a href={href('customers', r.customer_id)}>{r.customer}</a> : <span className="subtle">{t('c.guest')}</span>) },
            { key: 'items', label: t('bk.products'), render: (r) => (r.kinds ?? '').split(', ').filter(Boolean).map((k) => t(`kind.${k}`)).join(', ') },
            { key: 'value', label: t('bk.value'), align: 'r', render: (r) => chf(r.value) },
            { key: 'last', label: t('bk.lastStep'), render: (r) => <span className="subtle">{r.last_step?.replace(/_/g, ' ')}</span> },
            { key: 'order', label: t('col.order'), id: true, render: (r) => (r.order_id ? <a href={href('orders', r.order_id)}>{r.order_id}</a> : null) },
          ]}
        />
        {list.data && <Pager page={f.page} total={list.data.total} onPage={f.setPage} />}
      </Card>
    </>
  );
}

interface Detail { basket: { id: string; status: string; source: string; partner_site: string | null; paths_payload: unknown; created_at: string; hold_expires_at: string | null; extended_count: number; customer: string | null; customer_id: string | null }; travellers: Traveller[]; items: Item[]; events: Ev[]; order: { id: string; number: string } | null }

export function BasketDetail({ id }: { id: string }) {
  const { t } = useI18n();
  const { data, error, reload } = useApi<Detail>(`/baskets/${encodeURIComponent(id)}`);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const b = data.basket;
  return (
    <>
      <ScreenHead crumb={<a href={href('baskets')}>{t('nav.baskets')}</a>} title={t('bk.detail', { id: b.id })} status={<Status group="bstatus" value={b.status} />} sub={`${dateTime(b.created_at)} · ${t(`source.${b.source}`)}`} actions={data.order && <a className="btn" href={href('orders', data.order.id)}>{t('col.order')} {data.order.number}</a>} />
      <div className="grid-3">
        <div className="stack">
          <Card title={t('od.items')} flush>
            <ItemsTable items={data.items} />
          </Card>
          <Card title={t('tv.title')} count={data.travellers.length} flush><TravellersTable travellers={data.travellers} /></Card>
          <Card title={t('od.timeline')}><Timeline events={data.events} /></Card>
        </div>
        <Card>
          <dl className="kv">
            <dt>{t('col.customer')}</dt><dd>{b.customer_id ? <a href={href('customers', b.customer_id)}>{b.customer}</a> : t('c.guest')}</dd>
            <dt>{t('col.source')}</dt><dd>{t(`source.${b.source}`)}</dd>
            {b.partner_site && <><dt>{t('bk.partnerSite')}</dt><dd>{b.partner_site}</dd></>}
            <dt>{t('bk.hold')}</dt><dd>{dateTime(b.hold_expires_at)}{b.extended_count > 0 && <><br /><span className="subtle">{t('od.extended', { n: b.extended_count })}</span></>}</dd>
            {b.paths_payload != null && <><dt>{t('bk.paths')}</dt><dd><pre className="subtle">{JSON.stringify(b.paths_payload, null, 2)}</pre></dd></>}
          </dl>
        </Card>
      </div>
    </>
  );
}

/** Full name, or the anonymised marker. */
export const travellerName = (tv: Traveller, t: (k: string) => string) => (tv.anonymised_at ? t('tv.anonymised') : [tv.first_name, tv.last_name].filter(Boolean).join(' ') || '–');
/** A card code (GA, half_fare, junior) or a pass kind (mybuxi-week, ...): its label, else the code itself. */
export const cardLabel = (c: string | null | undefined, t: (k: string) => string) => {
  if (!c) return '–';
  for (const k of [`card.${c}`, `pass.${c}`]) { const l = t(k); if (l !== k) return l; }
  return c;
};

/** A basket's travel party: who travels, fare type, birth date and card (the booker and saved companions marked). */
export function TravellersTable({ travellers, tickets, onRefund }: { travellers: Traveller[]; tickets?: { traveller_id: string | null; status?: string }[]; onRefund?: (tv: Traveller) => void }) {
  const { t } = useI18n();
  return (
    <DataTable
      rows={travellers}
      rowKey={(tv) => tv.id}
      empty={t('tv.none')}
      cols={[
        { key: 'n', label: t('col.name'), render: (tv) => <>{travellerName(tv, t)}{tv.is_booker && <> <Badge tone="info">{t('tv.booker')}</Badge></>}{tv.companion_id && <> <Badge>{t('tv.saved')}</Badge></>}</> },
        { key: 'ty', label: t('tv.type'), render: (tv) => t(`ttype.${tv.type}`) },
        { key: 'b', label: t('tv.birth'), render: (tv) => <span className="num">{tv.birth_date ? day(tv.birth_date.slice(0, 10)) : '–'}</span> },
        { key: 'c', label: t('tv.card'), render: (tv) => cardLabel(tv.travel_card, t) },
        ...(tickets ? [{ key: 'tk', label: t('od.tickets'), align: 'r' as const, render: (tv: Traveller) => {
          const own = tickets.filter((k) => k.traveller_id === tv.id);
          const off = own.filter((k) => k.status === 'cancelled').length;
          return <>{int(own.length)}{off > 0 && <><br /><span className="subtle">{t('tv.cancelledN', { n: off })}</span></>}</>;
        } }] : []),
        ...(tickets && onRefund ? [{ key: 'x', label: '', render: (tv: Traveller) => (tickets.some((k) => k.traveller_id === tv.id && k.status === 'valid') ? <button className="btn s" onClick={() => onRefund(tv)}>{t('od.refundTraveller')}</button> : null) }] : []),
      ]}
    />
  );
}

export function ItemsTable({ items }: { items: Item[] }) {
  const { t } = useI18n();
  return (
    <DataTable
      rows={items}
      rowKey={(i) => i.id}
      cols={[
        { key: 'kind', label: t('or.filter.kind'), render: (i) => <><span className={`badge plain kind-${i.kind}`}>{t(`kind.${i.kind}`)}</span><br /><span className="subtle">{i.operator}</span></> },
        { key: 'route', label: t('col.route'), render: (i) => <>{i.from_name}{i.to_name ? ` → ${i.to_name}` : ''}{i.zone && <><br /><span className="subtle">{zoneName(i.zone)}</span></>}</> },
        { key: 'dep', label: t('col.departure'), render: (i) => <span className="num">{dateTime(i.departure)}{i.proposed_time && i.requested_time && <ShiftNote min={Math.round((Date.parse(i.proposed_time) - Date.parse(i.requested_time)) / 60000)} />}</span> },
        { key: 'trav', label: t('col.travellers'), align: 'r', render: (i) => <>{i.travellers.length}{i.travellers.filter((x) => x.pass).map((x) => <span key={x.traveller_id}><br /><span className="subtle">{t(`pass.${x.pass!.kind}`)} {x.pass!.number}</span></span>)}</> },
        { key: 'price', label: t('col.price'), align: 'r', render: (i) => chf(i.price_chf) },
      ]}
    />
  );
}

/** How far the shuttle's time is from the one asked for, in words (earlier or later), never a signed number. */
function ShiftNote({ min }: { min: number }) {
  const { t } = useI18n();
  if (!min) return null;
  return <><br /><span className="subtle">{t(min < 0 ? 'od.shiftEarlier' : 'od.shiftLater', { min: Math.abs(min) })}</span></>;
}
