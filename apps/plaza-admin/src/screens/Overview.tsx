import { useApi, qs } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, pct, shortDay, day, dateTime, eventName } from '../format.js';
import { href } from '../router.js';
import type { Ev } from '../types.js';
import { Card, DateRange, ErrorBox, Kpi, Kpis, Loading, ScreenHead, Badge } from '../kit/Kit.js';
import { Legend, SERIES, StackedBars } from '../kit/Charts.js';
import { useFilters } from './common.js';

interface Data {
  kpis: { revenue: number; paidOrders: number; conversion: number; avgBasket: number; refunds: number; refundCount: number; baskets: number };
  revenueByDay: { day: string; train: number; ondemand: number; pass: number }[];
  feed: Ev[];
}

export function Overview({ query }: { query: Record<string, string> }) {
  const { t } = useI18n();
  const f = useFilters(query);
  const { data, error, reload } = useApi<Data>(`/overview${qs({ from: f.from, to: f.to })}`);
  const series = (['train', 'ondemand', 'pass'] as const).map((k) => ({ key: k, label: t(`kind.${k}`), color: SERIES[k] }));
  const rq = `?from=${f.from}&to=${f.to}`;
  return (
    <>
      <ScreenHead title={t('nav.overview')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
      {error && <ErrorBox error={error} retry={reload} />}
      {!data ? <Loading /> : (
        <>
          <Kpis>
            <Kpi label={t('ov.revenue')} value={chf(data.kpis.revenue, 0)} href={`#/reports${rq}`} />
            <Kpi label={t('ov.orders')} value={int(data.kpis.paidOrders)} href={`#/orders${rq}`} />
            <Kpi label={t('ov.conversion')} value={pct(data.kpis.conversion)} detail={t('ov.baskets', { n: int(data.kpis.baskets) })} href={`#/baskets${rq}`} />
            <Kpi label={t('ov.avgBasket')} value={chf(data.kpis.avgBasket)} />
            <Kpi label={t('ov.refunds')} value={chf(data.kpis.refunds, 0)} detail={t('ov.refundCount', { n: data.kpis.refundCount })} href={`#/orders${rq}&status=partially_refunded`} />
          </Kpis>
          <div className="grid-3">
            <Card title={t('ov.revenueByDay')} actions={<Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />}>
              <StackedBars data={data.revenueByDay.map((d) => ({ x: d.day, train: d.train, ondemand: d.ondemand, pass: d.pass }))} series={series} xLabel={shortDay} fmt={(v) => chf(v, 0)} />
            </Card>
            <Card title={t('ov.feed')} actions={<a href={href('events')}>{t('ov.allEvents')}</a>} flush>
              <ul className="feed">
                {data.feed.slice(0, 12).map((e) => (
                  <li key={e.id}>
                    <div className="row">
                      <b className="grow">{eventName(e)}</b>
                      {e.status !== 'ok' && <Badge tone="bad">{e.status}</Badge>}
                      {e.order_id ? <a href={href('orders', e.order_id)}>{e.order_number ?? e.order_id}</a> : e.basket_id ? <a href={href('baskets', e.basket_id)}>{e.basket_id}</a> : null}
                    </div>
                    <span className="subtle">{dateTime(e.ts)} · {t(`esrc.${e.source}`)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
