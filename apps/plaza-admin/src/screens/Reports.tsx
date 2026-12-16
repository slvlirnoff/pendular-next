import { useApi, qs } from '../api.js';
import { useI18n } from '../i18n.js';
import { chf, int, pct, day } from '../format.js';
import { href } from '../router.js';
import { Card, DateRange, ErrorBox, ExportMenu, Loading, ScreenHead } from '../kit/Kit.js';
import { DataTable, type Col } from '../kit/Table.js';
import { useFilters } from './common.js';

const REPORTS = [
  { name: 'daily-sales', key: 'dailySales', formats: ['csv', 'xlsx', 'pdf', 'json'] },
  { name: 'settlement', key: 'settlement', formats: ['xlsx', 'pdf', 'csv', 'json'] },
  { name: 'funnel', key: 'funnel', formats: ['csv', 'xlsx', 'pdf', 'json'] },
  { name: 'utilisation', key: 'utilisation', formats: ['csv', 'xlsx', 'pdf', 'json'] },
] as const;

type R = Record<string, string | number>;

export function Reports({ query, name }: { query: Record<string, string>; name?: string }) {
  const { t } = useI18n();
  const f = useFilters(query, { days: 30 });
  const rep = REPORTS.find((r) => r.name === name);
  const params = { from: f.from, to: f.to };
  if (!rep) {
    return (
      <>
        <ScreenHead title={t('nav.reports')} sub={`${day(f.from)} – ${day(f.to)}`} actions={<DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} />} />
        <div className="grid-2">
          {REPORTS.map((r) => (
            <Card key={r.name} title={t(`re.${r.key}`)} actions={<ExportMenu path={`/reports/${r.name}`} params={params} formats={[...r.formats]} />}>
              <span className="muted">{t(`re.${r.key}.d`)}</span>
              <div><a className="btn s" href={`${href('reports', r.name)}${qs(params)}`}>{t('re.open')}</a></div>
            </Card>
          ))}
        </div>
      </>
    );
  }
  return <ReportView rep={rep} f={f} />;
}

function ReportView({ rep, f }: { rep: (typeof REPORTS)[number]; f: ReturnType<typeof useFilters> }) {
  const { t } = useI18n();
  const params = { from: f.from, to: f.to };
  const { data, error, reload, busy } = useApi<{ rows: R[]; refundsByDay?: R[]; zones?: R[]; noOffer?: R[] }>(`/reports/${rep.name}${qs(params)}`);
  const c = (key: string, label: string, render: (r: R) => React.ReactNode, align?: 'r'): Col<R> => ({ key, label, render, align });
  const cols: Record<string, Col<R>[]> = {
    'daily-sales': [c('d', t('col.day'), (r) => day(String(r.day))), c('k', t('or.filter.kind'), (r) => t(`kind.${r.kind}`)), c('s', t('col.source'), (r) => t(`source.${r.source}`)), c('o', t('col.orders'), (r) => int(r.orders), 'r'), c('v', t('col.revenue'), (r) => chf(r.revenue), 'r')],
    settlement: [c('m', t('col.month'), (r) => `${String(r.month).slice(5, 7)}.${String(r.month).slice(0, 4)}`), c('op', t('col.operator'), (r) => String(r.operator)), c('b', t('col.bookings'), (r) => int(r.bookings), 'r'), c('g', t('col.gross'), (r) => chf(r.gross), 'r'), c('rf', t('od.refunds'), (r) => chf(r.refunds), 'r'), c('due', t('col.due'), (r) => <b>{chf(r.due)}</b>, 'r')],
    funnel: [c('w', t('col.week'), (r) => day(String(r.week))), c('s', t('col.source'), (r) => t(`source.${r.source}`)), c('c', t('bk.created'), (r) => int(r.created), 'r'), c('ch', t('bk.checkout'), (r) => int(r.checkout), 'r'), c('p', t('bk.paid'), (r) => int(r.paid), 'r'), c('a', t('bk.abandoned'), (r) => int(r.abandoned), 'r'), c('e', t('bk.expired'), (r) => int(r.expired), 'r'), c('x', t('bk.extended'), (r) => int(r.extended), 'r'), c('cv', t('ov.conversion'), (r) => pct(Number(r.conversion)), 'r')],
    utilisation: [c('z', t('col.zone'), (r) => String(r.zone)), c('n', t('col.rides'), (r) => int(r.n), 'r'), c('v', t('col.revenue'), (r) => chf(r.revenue), 'r')],
  };
  const rows = rep.name === 'utilisation' ? data?.zones ?? [] : data?.rows ?? [];
  return (
    <>
      <ScreenHead crumb={<a href={`${href('reports')}${qs(params)}`}>{t('nav.reports')}</a>} title={t(`re.${rep.key}`)} sub={t(`re.${rep.key}.d`)} actions={<><DateRange from={f.from} to={f.to} onChange={(from, to) => f.set({ from, to })} /><ExportMenu path={`/reports/${rep.name}`} params={params} formats={[...rep.formats]} /></>} />
      {error && <ErrorBox error={error} retry={reload} />}
      {!data ? <Loading /> : (
        <>
          <Card title={t(`re.${rep.key}`)} count={int(rows.length)} flush><DataTable busy={busy} rows={rows} rowKey={(r) => JSON.stringify(r)} cols={cols[rep.name]!} /></Card>
          {rep.name === 'daily-sales' && data.refundsByDay && (
            <Card title={t('od.refunds')} flush><DataTable rows={data.refundsByDay} rowKey={(r) => String(r.day)} cols={[c('d', t('col.day'), (r) => day(String(r.day))), c('a', t('col.amount'), (r) => chf(r.amount), 'r')]} /></Card>
          )}
          {rep.name === 'utilisation' && data.noOffer && (
            <Card title={t('ri.noOffer')} flush><DataTable rows={data.noOffer} rowKey={(r) => String(r.reason)} cols={[c('r', t('col.reasonCol'), (r) => t(`ri.reason.${r.reason}`)), c('n', t('col.count'), (r) => int(r.n), 'r')]} /></Card>
          )}
        </>
      )}
    </>
  );
}
