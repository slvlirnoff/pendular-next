import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A6: employees, geocoding quality and the fix queue. W4 builds upload, mapping, the pin map. */
export function Employees() {
  const { t } = useI18n();
  const res = useRoute('GET /api/employees', { query: { pageSize: 25 } });
  return (
    <Show res={res}>
      {(list) => (
        <>
          <ScreenHead id="A6" title={t('d.employees.title')} sub={`${list.total} · ${Object.entries(list.bySegment).map(([k, v]) => `${k} ${v}`).join(' · ')} · ${Object.entries(list.byQuality).map(([k, v]) => `${k} ${v}`).join(' · ')}`} owner="W4" />
          <section className="pd-card" style={{ padding: 0 }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Id</th>
                  <th>{t('d.col.employee')}</th>
                  <th>Site</th>
                  <th>Town</th>
                  <th>Geocode</th>
                  <th>Segment</th>
                  <th className="num">PT</th>
                  <th className="num">Car</th>
                  <th className="num">PT/car</th>
                </tr>
              </thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>
                      {r.name}
                      <div className="pd-k">{r.department}</div>
                    </td>
                    <td>{r.siteId}</td>
                    <td>{r.town}</td>
                    <td>{r.quality}</td>
                    <td>{r.segment ? <span style={{ color: `var(--seg-${r.segment})`, fontWeight: 600 }}>{r.segment}</span> : '–'}</td>
                    <td className="num">{r.ptMin ?? '–'}</td>
                    <td className="num">{r.carMin ?? '–'}</td>
                    <td className="num">{r.ptCarRatio?.toFixed(2) ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </Show>
  );
}
