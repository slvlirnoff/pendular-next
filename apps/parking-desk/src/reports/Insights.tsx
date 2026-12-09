import { ScreenHead, Show, Stat, useI18n, useRoute } from '@pareto/parking-ui';

/** A9: finders and reach shares. W5 builds the MapLibre map with Prism's hectare layers, carpool and shuttle cards. */
export function Insights({ siteId }: { siteId: string }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/insights/:siteId', { params: { siteId } });
  return (
    <Show res={res}>
      {(v) => (
        <>
          <ScreenHead id="A9" title={t('d.insights.title')} sub={`${siteId} · PT within 45 min: ${v.within.pt.m45}% · ${v.cells.length} map cells`} owner="W5" />
          <div className="pd-stats">
            {v.finders.map((f) => (
              <Stat key={f.id} label={l(f.name)} value={f.count} />
            ))}
          </div>
          {v.provisional ? <p className="pd-banner">Carpool crews and shuttles come with the insights compute (W7).</p> : null}
        </>
      )}
    </Show>
  );
}
