import { useApi, qs } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, day, dateTime, time } from '../format.js';
import { href } from '../router.js';
import { Card, DateRange, Empty, ErrorBox, Kpi, Kpis, Loading, ScreenHead } from '../kit/Kit.js';
import { Heatmap, HBars } from '../kit/Charts.js';
import { DataTable } from '../kit/Table.js';
import { useFilters } from './common.js';

interface Data {
  byHour: { dow: number; hour: number; n: number }[];
  zones: { zone: string; n: number; revenue: number }[];
  noOffer: { total: number; byReason: { reason: string; n: number }[] };
  avgShiftMin: number; shifted: number; rides: number;
  list: { id: string; basket_id: string; from_name: string; to_name: string; requested_time: string | null; proposed_time: string | null; departure: string; price_chf: number; travellers: number; order_id: string | null; number: string | null }[];
}

export function Rides({ query }: { query: Record<string, string> }) {
  const { t } = useI18n();
  // Operators care most about the rides still to come: the default range runs two weeks ahead.
  const f = useFilters(query, { days: 30, ahead: 14 });
  const { data, error, reload } = useApi<Data>(`/rides${qs({ from: f.from, to: f.to })}`);
  return (
    <>
      <ScreenHead title={t('nav.rides')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
      {error && <ErrorBox error={error} retry={reload} />}
      {!data ? <Loading /> : data.rides === 0 && data.noOffer.total === 0 ? <Card><Empty /></Card> : (
        <>
          <Kpis>
            <Kpi label={t('ri.rides')} value={int(data.rides)} />
            <Kpi label={t('ri.shifted')} value={int(data.shifted)} detail={data.rides ? `${Math.round((data.shifted / data.rides) * 100)} %` : ''} />
            <Kpi label={t('ri.avgShift')} value={`${Math.round(data.avgShiftMin)} min`} />
            <Kpi label={t('ri.noOffer')} value={int(data.noOffer.total)} />
          </Kpis>
          <Card title={t('ri.heat')}>
            <Heatmap cells={data.byHour} dayLabel={(d) => t(`dow.${d}`)} fmt={(n) => `${n} ${t('col.rides')}`} />
          </Card>
          <div className="grid-2">
            <Card title={t('ri.zones')}><HBars rows={data.zones.map((z) => ({ label: z.zone, value: z.n, detail: chf(z.revenue, 0) }))} fmt={int} /></Card>
            <Card title={t('ri.reasons')}><HBars rows={data.noOffer.byReason.map((r) => ({ label: t(`ri.reason.${r.reason}`), value: r.n }))} fmt={int} color="var(--series-ondemand)" /></Card>
          </div>
          <Card title={t('ri.list')} count={data.list.length} flush>
            <DataTable
              rows={data.list}
              rowKey={(r) => r.id}
              cols={[
                { key: 'o', label: t('col.order'), id: true, render: (r) => (r.order_id ? <a href={href('orders', r.order_id)}>{r.number}</a> : r.basket_id) },
                { key: 'r', label: t('col.route'), render: (r) => `${r.from_name} → ${r.to_name}` },
                { key: 'req', label: t('col.requested'), render: (r) => <span className="num">{dateTime(r.requested_time)}</span> },
                { key: 'pro', label: t('col.proposed'), render: (r) => <span className="num">{r.proposed_time ? time(r.proposed_time) : '–'}</span> },
                { key: 'tv', label: t('col.travellers'), align: 'r', render: (r) => r.travellers },
                { key: 'p', label: t('col.price'), align: 'r', render: (r) => chf(r.price_chf) },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
