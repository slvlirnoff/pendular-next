import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** E4: book a day or release my space. W6 builds the calendar interactions, half days, undo. */
export function Book() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/calendar', { query: { month: '2026-12' } });
  return (
    <Show res={res}>
      {(c) => (
        <>
          <ScreenHead id="E4" title={t('m.book.title')} sub={`${c.carParkId} · quota ${c.quota.used}/${c.quota.perMonth ?? '–'}`} owner="W6" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
            {c.days
              .filter((d) => d.book.state !== 'closed')
              .map((d) => (
                <div key={d.date} className="pd-card" style={{ padding: 8, textAlign: 'center', opacity: d.book.state === 'past' ? 0.5 : 1 }}>
                  <b>{Number(d.date.slice(8))}</b>
                  <div className="pd-k">{d.mine.state !== 'none' ? d.mine.state : d.book.state === 'free' ? `${d.book.left} left` : d.book.state}</div>
                </div>
              ))}
          </div>
        </>
      )}
    </Show>
  );
}
