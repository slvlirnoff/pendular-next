import { Money, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A8: revenue and cost by month. W5 builds cost centres, budget, what-if, payroll export. */
export function Finance() {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/finance', { query: { month: '2026-12' } });
  return (
    <Show res={res}>
      {(f) => (
        <>
          <ScreenHead id="A8" title={t('d.finance.title')} sub={f.month} owner="W5" />
          <section className="pd-card" style={{ padding: 0 }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Basis</th>
                  <th className="num">Month</th>
                  <th className="num">Year to date</th>
                </tr>
              </thead>
              <tbody>
                {f.lines.map((l) => (
                  <tr key={l.kind}>
                    <td>{l.kind}</td>
                    <td className="pd-k">{l.basis}</td>
                    <td className="num">
                      <Money chf={l.month} lang={lang} />
                    </td>
                    <td className="num">
                      <Money chf={l.yearToDate} lang={lang} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <b>Net</b>
                  </td>
                  <td />
                  <td className="num">
                    <b>
                      <Money chf={f.net.month} lang={lang} />
                    </b>
                  </td>
                  <td className="num">
                    <b>
                      <Money chf={f.net.yearToDate} lang={lang} />
                    </b>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </>
      )}
    </Show>
  );
}
