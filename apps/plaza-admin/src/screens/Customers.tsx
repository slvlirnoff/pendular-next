import { useState } from 'react';
import { useApi, qs, post } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, date, dateTime } from '../format.js';
import { href } from '../router.js';
import type { Companion, Customer, List, Me } from '../types.js';
import { Badge, Card, Chips, ErrorBox, ExportMenu, FilterBar, Loading, Notice, ScreenHead, SearchBox } from '../kit/Kit.js';
import { DataTable, Pager } from '../kit/Table.js';
import { OrderRows } from './Orders.js';
import { cardLabel } from './Baskets.js';
import { day } from '../format.js';
import { useFilters } from './common.js';

interface Row extends Customer { orders: number | null; spent: number | null; last_order: string | null }

export function Customers({ query, me }: { query: Record<string, string>; me: Me }) {
  const { t } = useI18n();
  // An operator sees customers by name only: no contact, SwissPass or card columns, no SwissPass filter.
  const op = me.role === 'operator';
  const f = useFilters(query);
  const params = { q: query.q, status: query.status };
  const list = useApi<List<Row>>(`/customers${qs({ ...params, page: f.page })}`);
  return (
    <>
      <ScreenHead title={t('nav.customers')} sub={list.data ? int(list.data.total) : undefined} />
      <Card title={t('nav.customers')} count={list.data ? int(list.data.total) : undefined} flush actions={<ExportMenu path="/customers" params={params} />}>
        <div className="pad">
          <FilterBar>
            <SearchBox value={query.q ?? ''} onChange={(v) => f.set({ q: v, from: undefined, to: undefined })} placeholder={t(op ? 'cu.searchHintOp' : 'cu.searchHint')} />
            {!op && <Chips value={query.status ?? ''} onChange={(v) => f.set({ status: v, from: undefined, to: undefined })} options={[{ value: 'swisspass', label: t('cu.swisspass') }, { value: 'guest', label: t('cu.guest') }]} />}
          </FilterBar>
        </div>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        <DataTable
          busy={list.busy}
          rows={list.data?.rows ?? []}
          rowKey={(r) => r.id}
          cols={[
            { key: 'id', label: t('col.id'), id: true, render: (r) => <a href={href('customers', r.id)}>{r.id}</a> },
            { key: 'n', label: t('col.name'), render: (r) => <>{r.name}{r.email && <><br /><span className="subtle">{r.email}</span></>}</> },
            ...(op ? [] : [
              { key: 'sp', label: t('col.swisspass'), render: (r: Row) => (r.swisspass_uid ? <Badge tone="info">{t('cu.swisspass')}</Badge> : <Badge>{t('cu.guest')}</Badge>) },
              { key: 'tc', label: t('col.travelCards'), render: (r: Row) => r.travel_cards.map((x) => cardLabel(x, t)).join(', ') },
            ]),
            { key: 'o', label: t('col.orders'), align: 'r', render: (r) => int(r.orders) },
            { key: 's', label: t('col.spent'), align: 'r', render: (r) => chf(r.spent) },
            { key: 'l', label: t('col.lastOrder'), render: (r) => <span className="num">{dateTime(r.last_order)}</span> },
          ]}
        />
        {list.data && <Pager page={f.page} total={list.data.total} onPage={f.setPage} />}
      </Card>
    </>
  );
}

export function CustomerDetail({ id, me }: { id: string; me: Me }) {
  const { t } = useI18n();
  const { data, error, reload, setData } = useApi<{ customer: Customer; companions: Companion[]; orders: never[] }>(`/customers/${encodeURIComponent(id)}`);
  const [confirm, setConfirm] = useState(false);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const c = data.customer;
  const op = me.role === 'operator';
  return (
    <>
      <ScreenHead
        crumb={<a href={href('customers')}>{t('nav.customers')}</a>}
        title={c.name ?? c.id}
        status={op ? undefined : c.swisspass_uid ? <Badge tone="info">{t('cu.swisspass')}</Badge> : <Badge>{t('cu.guest')}</Badge>}
        sub={c.anonymised_at ? t('cu.anonymised', { date: date(c.anonymised_at) }) : op ? undefined : [c.email, c.phone].filter(Boolean).join(' · ')}
        actions={me.role === 'admin' && !c.anonymised_at && <button className="btn danger" onClick={() => setConfirm(true)}>{t('cu.anonymise')}</button>}
      />
      {confirm && (
        <Notice tone="warn">
          {t('cu.anonymiseConfirm')}{' '}
          <button className="btn s danger" onClick={async () => { setData(await post(`/customers/${c.id}/anonymise`)); setConfirm(false); }}>{t('cu.anonymise')}</button>{' '}
          <button className="btn s" onClick={() => setConfirm(false)}>{t('c.cancel')}</button>
        </Notice>
      )}
      <Card>
        <dl className="kv">
          <dt>{t('col.id')}</dt><dd>{c.id}</dd>
          {!op && <><dt>{t('col.swisspass')}</dt><dd>{c.swisspass_uid ?? '–'}</dd></>}
          {!op && <><dt>{t('col.travelCards')}</dt><dd>{c.travel_cards.map((x) => cardLabel(x, t)).join(', ') || '–'}</dd></>}
          <dt>{t('col.created')}</dt><dd>{date(c.created_at)}</dd>
        </dl>
      </Card>
      {me.role !== 'operator' && (
        <Card title={t('tv.companions')} count={data.companions.length} flush>
          <DataTable
            rows={data.companions}
            rowKey={(p) => p.id}
            empty={t('tv.none')}
            cols={[
              { key: 'n', label: t('col.name'), render: (p) => (p.anonymised_at ? t('tv.anonymised') : [p.first_name, p.last_name].filter(Boolean).join(' ')) },
              { key: 'r', label: t('tv.relation'), render: (p) => (p.relation ? t(`relation.${p.relation}`) : '–') },
              { key: 'b', label: t('tv.birth'), render: (p) => <span className="num">{p.birth_date ? day(p.birth_date.slice(0, 10)) : '–'}</span> },
              { key: 'c', label: t('tv.card'), render: (p) => cardLabel(p.travel_card, t) },
            ]}
          />
        </Card>
      )}
      <Card title={t('col.orders')} count={data.orders.length} flush><OrderRows rows={data.orders} /></Card>
    </>
  );
}
