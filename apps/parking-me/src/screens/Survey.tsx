import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** E6: the yearly mobility survey. W6 builds the typical week, willingness per lever, barrier. */
export function Survey() {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/me/survey', {});
  return (
    <Show res={res}>
      {(s) => (
        <>
          <ScreenHead id="E6" title={t('m.survey.title')} sub={`${s.year} · ${s.open.from} → ${s.open.to}${s.answer ? ' · answered' : ''}`} owner="W6" />
          {s.alternatives.map((a) => (
            <p key={a.mode} className="pd-card">
              <b>{a.mode}</b> · {l(a.why)}
            </p>
          ))}
        </>
      )}
    </Show>
  );
}
