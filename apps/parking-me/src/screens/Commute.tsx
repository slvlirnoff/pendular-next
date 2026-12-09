import { CommuteBars, formatChf, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** E2: options side by side (Pareto). W6 builds the time/cost/CO2 switch and offer effects. */
export function Commute() {
  const { t, l, lang } = useI18n();
  const res = useRoute('GET /api/me/commute', {});
  return (
    <Show res={res}>
      {(c) => (
        <>
          <ScreenHead id="E2" title={t('m.commute.title')} sub={`${c.employee.home.address}, ${c.employee.home.town}`} owner="W6" />
          {c.record ? (
            <section className="pd-card">
              <CommuteBars record={c.record} measure="yearlyChf" labels={{ car: 'Car', pt: 'Bus and train', parkRail: 'Park and Rail', ebike: 'E-bike', bike: 'Bike' }} format={(v) => formatChf(v, lang)} current={c.current === 'carpool' ? null : c.current} />
            </section>
          ) : null}
          {c.effects.map((e) => (
            <p key={e.offerId} className="pd-banner">
              {l(e.sentence)}
            </p>
          ))}
          {c.pareto ? <span className="pd-k">Pareto: {c.pareto.options.length} options</span> : null}
        </>
      )}
    </Show>
  );
}
