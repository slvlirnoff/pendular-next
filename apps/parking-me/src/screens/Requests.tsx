import { ScreenHead, Show, StatusChip, useI18n, useRoute } from '@pareto/parking-ui';

/** E5: my requests with status and the decision sentence. W6 builds appeal and next best options. */
export function Requests() {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/me/requests', {});
  return (
    <Show res={res}>
      {(rs) => (
        <>
          <ScreenHead id="E5" title={t('m.requests.title')} owner="W6" />
          {rs.map((r) => (
            <section key={r.request.id} className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b>{l(r.offer.name)}</b>
                <StatusChip status={r.request.status} label={r.request.status} />
              </span>
              {r.rank ? <span>{l(r.rank)}</span> : null}
              {r.request.decision ? <span className="pd-k">{l(r.request.decision.sentence)}</span> : null}
            </section>
          ))}
        </>
      )}
    </Show>
  );
}
