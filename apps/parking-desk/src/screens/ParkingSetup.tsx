import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A4: sites, car parks, pools. W4 adds the MapLibre map and editing. */
export function ParkingSetup() {
  const { t } = useI18n();
  const res = useRoute('GET /api/company', {});
  return (
    <Show res={res}>
      {(c) => (
        <>
          <ScreenHead id="A4" title={t('d.setup.title')} sub={`${c.sites.length} sites · ${c.carParks.length} car parks · ${c.carParks.reduce((a, p) => a + p.totalSpaces, 0)} spaces`} owner="W4" />
          {c.carParks.map((p) => (
            <section key={p.id} className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2>
                {p.name} <span className="pd-k">· {p.kind} · {p.totalSpaces} spaces</span>
              </h2>
              <span className="pd-k">{p.address}</span>
              <div className="pd-bar" style={{ height: 14 }} aria-hidden="true">
                {c.pools
                  .filter((q) => q.carParkId === p.id)
                  .map((q) => (
                    <span key={q.id} title={`${q.category} ${q.spaces}`} style={{ width: `${(q.spaces / p.totalSpaces) * 100}%`, background: `var(--pool-${q.category === 'reducedMobility' ? 'reduced' : q.category})`, borderRight: '1px solid #fff' }} />
                  ))}
              </div>
              <span className="pd-k">
                {c.pools
                  .filter((q) => q.carParkId === p.id)
                  .map((q) => `${q.category} ${q.spaces}`)
                  .join(' · ')}
              </span>
            </section>
          ))}
        </>
      )}
    </Show>
  );
}
