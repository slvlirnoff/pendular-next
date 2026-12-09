import type { SplitPart } from '@pareto/parking/contract';
import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

function Split({ title, parts }: { title: string; parts: SplitPart[] }) {
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <h2>{title}</h2>
      {parts
        .slice()
        .sort((a, b) => b.pct - a.pct)
        .map((p) => (
          <div key={p.label} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 48px', gap: 8, alignItems: 'center' }}>
            <span>{p.label}</span>
            <span className="pd-bar">
              <span style={{ width: `${p.pct}%`, background: 'var(--accent)' }} />
            </span>
            <span style={{ textAlign: 'right' }}>{p.pct}%</span>
          </div>
        ))}
    </section>
  );
}

/** A10: allocated, modelled, declared. W5 builds trend, gap list, survey rates, Scope 3 export. */
export function ModalSplit() {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/modal-split', {});
  return (
    <Show res={res}>
      {(v) => (
        <>
          <ScreenHead id="A10" title={t('d.modalSplit.title')} sub={`${l(v.gap.sentence)} · survey ${v.survey.responded} of ${v.survey.staff}`} owner="W5" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <Split title="Allocated" parts={v.allocated} />
            <Split title="Modelled" parts={v.modelled} />
            <Split title="Declared" parts={v.declared} />
          </div>
        </>
      )}
    </Show>
  );
}
