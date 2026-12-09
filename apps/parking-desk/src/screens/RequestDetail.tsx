import { CommuteBars, ScreenHead, Show, StatusChip, useI18n, useRoute } from '@pareto/parking-ui';

/** A2: a request with the commute evidence. W4 builds the full screen (Pareto comparison, Paths trips, decision). */
export function RequestDetail({ id }: { id: string }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/requests/:id', { params: { id } });
  return (
    <Show res={res}>
      {(d) => (
        <>
          <ScreenHead id="A2" title={`${d.employee.firstName} ${d.employee.lastName} · ${l(d.offer.name)}`} sub={`${d.employee.department}, ${d.employee.siteId} · ${d.employee.home.address}, ${d.employee.home.town}`} owner="W4" />
          <div>
            <StatusChip status={d.request.status} label={d.request.status} /> {d.placement ? <span className="pd-k">{l(d.placement.sentence)}</span> : null}
          </div>
          {d.request.appeal ? <blockquote className="pd-card">“{d.request.appeal.text}”</blockquote> : null}
          {d.commute ? (
            <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2>
                {t('d.request.title')} · PT/car {d.commute.ptCarRatio.toFixed(2)} · {d.commute.segment}
              </h2>
              <CommuteBars record={d.commute} measure="minutes" labels={{ car: 'Car', pt: 'PT', parkRail: 'P+Rail', ebike: 'E-bike', bike: 'Bike' }} format={(v) => `${v} min`} current="car" />
            </section>
          ) : null}
        </>
      )}
    </Show>
  );
}
