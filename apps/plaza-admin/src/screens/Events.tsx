import { useState } from 'react';
import { useApi, qs, post } from '../api.js';
import { useI18n } from '../i18n.js';
import { int, day, dateTime, eventName } from '../format.js';
import { href } from '../router.js';
import type { Ev, List, Me } from '../types.js';
import { Badge, Card, Chips, DateRange, ErrorBox, ExportMenu, FilterBar, Notice, ScreenHead, SearchBox, Select } from '../kit/Kit.js';
import { DataTable, Pager } from '../kit/Table.js';
import { useFilters } from './common.js';

const SOURCES = ['swisspass', 'stripe', 'osdm_smapi', 'osdm_ondemand', 'shop', 'admin'];

export function Events({ query, me }: { query: Record<string, string>; me: Me }) {
  const { t } = useI18n();
  const f = useFilters(query);
  const params = { from: f.from, to: f.to, source: query.source, status: query.status, q: query.q };
  const list = useApi<List<Ev>>(`/events${qs({ ...params, page: f.page })}`);
  const [note, setNote] = useState('');
  const replay = async (e: Ev) => {
    const r = await post<{ result: string }>(`/events/${e.id}/replay`);
    setNote(t('ev.replayed', { result: r.result }));
    list.reload();
  };
  return (
    <>
      <ScreenHead title={t('nav.events')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
      {note && <Notice>{note}</Notice>}
      <Card title={t('nav.events')} count={list.data ? int(list.data.total) : undefined} flush actions={<ExportMenu path="/events" params={params} />}>
        <div className="pad">
          <FilterBar>
            <SearchBox value={query.q ?? ''} onChange={(v) => f.set({ q: v })} placeholder={t('ev.searchHint')} />
            <Select label={t('ev.source')} value={query.source ?? ''} onChange={(v) => f.set({ source: v })} options={SOURCES.map((s) => ({ value: s, label: t(`esrc.${s}`) }))} />
            <Chips value={query.status ?? ''} onChange={(v) => f.set({ status: v })} options={[{ value: 'failed', label: t('ev.failed') }]} />
          </FilterBar>
        </div>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        <DataTable
          busy={list.busy}
          rows={list.data?.rows ?? []}
          rowKey={(e) => String(e.id)}
          cols={[
            { key: 'ts', label: t('col.time'), render: (e) => <span className="num">{dateTime(e.ts)}</span> },
            { key: 'src', label: t('ev.source'), render: (e) => t(`esrc.${e.source}`) },
            { key: 'dir', label: t('col.direction'), render: (e) => <span className="subtle">{t(`edir.${e.direction}`)}</span> },
            { key: 'type', label: t('col.type'), render: (e) => <>{eventName(e)} {e.status !== 'ok' && <Badge tone={e.status === 'no_offer' ? 'warn' : 'bad'}>{e.status}</Badge>}</> },
            { key: 'ms', label: t('col.duration'), align: 'r', render: (e) => (e.duration_ms != null ? `${e.duration_ms} ms` : '') },
            { key: 'b', label: t('col.order'), id: true, render: (e) => (e.order_id ? <a href={href('orders', e.order_id)}>{e.order_number ?? e.order_id}</a> : e.basket_id ? <a href={href('baskets', e.basket_id)}>{e.basket_id}</a> : null) },
            { key: 'x', label: '', render: (e) => (e.direction === 'webhook' && me.role !== 'operator' ? <button className="btn s" onClick={() => void replay(e)}>{t('ev.replay')}</button> : null) },
          ]}
        />
        {list.data && <Pager page={f.page} total={list.data.total} onPage={f.setPage} />}
      </Card>
    </>
  );
}
