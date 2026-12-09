import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** E3: offers for me, with the reason when not eligible. W6 builds the request form and exclusivity notes. */
export function Offers() {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/me/offers', {});
  return (
    <Show res={res}>
      {(offers) => (
        <>
          <ScreenHead id="E3" title={t('m.offers.title')} owner="W6" />
          {offers.map((o) => (
            <section key={o.offer.id} className="pd-card" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>
                <b>{l(o.offer.name)}</b>
                <div className="pd-k">{l(o.offer.description)}</div>
              </span>
              <span className="pd-pill" style={{ alignSelf: 'start', background: o.status === 'notEligible' ? 'var(--bg-alt)' : 'var(--accent-tint)', color: o.status === 'notEligible' ? 'var(--text-muted)' : 'var(--accent)' }}>
                {t(`m.status.${o.status}`)}
              </span>
            </section>
          ))}
        </>
      )}
    </Show>
  );
}
