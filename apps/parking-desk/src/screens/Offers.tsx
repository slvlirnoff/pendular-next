import { href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A5: offers and the offer editor. W4 builds the rules builder, exclusivity, price, process, calendar. */
export function Offers({ id }: { id?: string }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/offers', {});
  return (
    <Show res={res}>
      {(v) => {
        const sel = v.offers.find((o) => o.id === id) ?? v.offers[0]!;
        return (
          <>
            <ScreenHead id="A5" title={t('d.offers.title')} sub={`${v.offers.length} offers · ${v.exclusivityGroups.length} exclusivity groups`} owner="W4" />
            <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 16 }}>
              <nav className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {v.offers.map((o) => (
                  <a key={o.id} href={href('offers', o.id)} aria-current={o.id === sel.id ? 'page' : undefined}>
                    {l(o.name)}
                    <div className="pd-k">{o.process}</div>
                  </a>
                ))}
              </nav>
              <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h2>{l(sel.name)}</h2>
                <p>{l(sel.description)}</p>
                <pre className="pd-k" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                  {JSON.stringify(sel.eligibility, null, 1)}
                </pre>
              </section>
            </div>
          </>
        );
      }}
    </Show>
  );
}
