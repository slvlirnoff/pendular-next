import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A7: per pool and day, used vs capacity. W5 builds the calendar by half day and the gate list. */
export function Occupancy() {
  const { t } = useI18n();
  const res = useRoute('GET /api/occupancy', { query: { carParkId: 'lhq-garage', from: '2026-12-07', to: '2026-12-11' } });
  return (
    <Show res={res}>
      {(v) => {
        const days = [...new Set(v.cells.map((c) => c.date))];
        const pools = [...new Set(v.cells.map((c) => c.poolId))];
        return (
          <>
            <ScreenHead id="A7" title={t('d.occupancy.title')} sub={`${v.carParkId} · ${v.from} to ${v.to}`} owner="W5" />
            <section className="pd-card" style={{ padding: 0 }}>
              <table className="pd-table">
                <thead>
                  <tr>
                    <th>Pool</th>
                    {days.map((d) => (
                      <th key={d} className="num">
                        {d.slice(5)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pools.map((p) => (
                    <tr key={p}>
                      <td>{p}</td>
                      {days.map((d) => {
                        const c = v.cells.find((x) => x.poolId === p && x.date === d)!;
                        return (
                          <td key={d} className="num">
                            {c.granted + c.booked} / {c.capacity}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        );
      }}
    </Show>
  );
}
