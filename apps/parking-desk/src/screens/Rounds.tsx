import { href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

/** A3: rounds, and one round's tiers with candidates, granted and cut-off. W4 builds the tier editor, simulate, publish. */
export function Rounds({ id }: { id?: string }) {
  const { t, l } = useI18n();
  const list = useRoute('GET /api/rounds', {});
  return (
    <>
      <ScreenHead id="A3" title={t('d.rounds.title')} owner="W4" />
      <Show res={list}>
        {(rounds) => (
          <div className="pd-card" style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {rounds.map((r) => (
              <a key={r.id} href={href('rounds', r.id)}>
                {l(r.name)} · {r.status} · {r.requests} requests{r.granted !== null ? ` · ${r.granted} granted` : ''}
              </a>
            ))}
          </div>
        )}
      </Show>
      {id ? <RoundView id={id} /> : null}
    </>
  );
}

function RoundView({ id }: { id: string }) {
  const { l } = useI18n();
  const res = useRoute('GET /api/rounds/:id', { params: { id } });
  return (
    <Show res={res}>
      {(r) => (
        <section className="pd-card" style={{ padding: 0 }}>
          <h2 style={{ padding: '14px 16px' }}>
            {l(r.name)} · {r.capacity} spaces
          </h2>
          <table className="pd-table">
            <thead>
              <tr>
                <th>Tier</th>
                <th className="num">Candidates</th>
                <th className="num">Granted</th>
                <th className="num">Cut-off rank</th>
              </tr>
            </thead>
            <tbody>
              {r.policy.tiers.map((tier, i) => {
                const tr = r.result?.tiers.find((x) => x.tierId === tier.id);
                return (
                  <tr key={tier.id}>
                    <td>
                      {i + 1}. {l(tier.name)}
                    </td>
                    <td className="num">{tr?.candidates ?? '–'}</td>
                    <td className="num">{tr?.granted ?? '–'}</td>
                    <td className="num">{tr?.cutOffRank ?? '–'}</td>
                  </tr>
                );
              })}
              <tr>
                <td>Waitlist</td>
                <td className="num">{r.result?.waitlist.length ?? '–'}</td>
                <td />
                <td />
              </tr>
            </tbody>
          </table>
        </section>
      )}
    </Show>
  );
}
