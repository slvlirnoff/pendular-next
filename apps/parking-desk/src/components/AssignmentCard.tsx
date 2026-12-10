/**
 * K4, A3: what the assignment pass did after the ranking (K1): who got an accessible or EV space,
 * car park preferences met or missed, reduced-mobility holders on a standard space (overflow) and
 * the EV waitlist (EV wishes on a standard space, in round order).
 */
import { useState } from 'react';
import type { Placement, RoundPolicy, RoundResult } from '@pareto/parking';
import { href, useI18n } from '@pareto/parking-ui';

export interface AssignmentSummary {
  granted: number;
  assigned: number;
  accessible: number;
  ev: number;
  evMet: number;
  prefFirst: number;
  prefMissed: number;
  byCarPark: { carParkId: string; n: number }[];
  accessibleOverflow: string[];
  evList: string[];
}

/** Pure: the counts the card shows. */
export function summariseAssignment(result: Pick<RoundResult, 'tiers' | 'assignment'>): AssignmentSummary {
  const granted: Placement[] = result.tiers.flatMap((t) => t.placements.filter((p) => p.granted));
  const withA = granted.filter((p) => p.assigned);
  const byCp = new Map<string, number>();
  for (const p of withA) byCp.set(p.assigned!.carParkId, (byCp.get(p.assigned!.carParkId) ?? 0) + 1);
  return {
    granted: granted.length,
    assigned: withA.length,
    accessible: withA.filter((p) => p.assigned!.features.includes('accessible')).length,
    ev: withA.filter((p) => p.assigned!.features.includes('ev')).length,
    evMet: withA.filter((p) => p.assigned!.ev === 'met').length,
    prefFirst: withA.filter((p) => p.assigned!.prefRank === 1).length,
    prefMissed: withA.filter((p) => (p.assigned!.prefRank ?? 1) > 1).length,
    byCarPark: [...byCp.entries()].map(([carParkId, n]) => ({ carParkId, n })).sort((a, b) => b.n - a.n),
    accessibleOverflow: result.assignment?.accessibleOverflow ?? [],
    evList: result.assignment?.evList ?? [],
  };
}

export function AssignmentCard({ result, policy, names, carParkName }: { result: RoundResult; policy: RoundPolicy; names: Record<string, string>; carParkName(id: string): string }) {
  const { t } = useI18n();
  const [allEv, setAllEv] = useState(false);
  const s = summariseAssignment(result);
  if (!s.assigned && !s.accessibleOverflow.length && !s.evList.length) return null;
  const tierOf = new Map(result.tiers.flatMap((tr) => tr.placements.map((p) => [p.employeeId, tr.tierId] as const)));
  const tierNo = (id: string) => policy.tiers.findIndex((x) => x.id === tierOf.get(id)) + 1;
  const person = (id: string) => {
    // Desk rule: a person's name opens their person page.
    return (
      <a href={href('people', id)} style={{ fontWeight: 600 }}>
        {names[id] ?? id}
      </a>
    );
  };
  const evShown = allEv ? s.evList : s.evList.slice(0, 8);
  return (
    // N3: folded under its one-line summary; it opens by itself when a reduced-mobility holder has no accessible space.
    <details className="pd-card dk-fold" aria-label={t('d.k4.assignTitle')} open={s.accessibleOverflow.length > 0 || undefined}>
      <summary>
        <h2>{t('d.k4.assignTitle')}</h2>
        <span className="pd-k">
          {t('d.b4.assign.line', { ev: s.ev, acc: s.accessible, list: s.evList.length })}
          {s.accessibleOverflow.length ? ` · ${t('prepublish.accessibleOverflow', { n: s.accessibleOverflow.length })}` : ''}
        </span>
      </summary>
      <div className="pd-k">{t('d.k4.assignSub')}</div>
      <div className="dk-facts" style={{ marginTop: 0 }}>
        {s.byCarPark.map((c) => (
          <span key={c.carParkId}>
            {carParkName(c.carParkId)} <b>{c.n}</b>
          </span>
        ))}
        <span>
          {t('d.k4.f.accessible')} <b>{s.accessible}</b>
        </span>
        <span>
          {t('d.k4.f.ev')} <b>{s.ev}</b> <span className="pd-k">{t('d.k4.evMetN', { n: s.evMet })}</span>
        </span>
        {s.prefFirst || s.prefMissed ? (
          <span>
            {t('d.k4.prefFirstN', { n: s.prefFirst })} · {t('d.k4.prefMissedN', { n: s.prefMissed })}
          </span>
        ) : null}
      </div>
      <div style={{ borderLeft: `4px solid ${s.accessibleOverflow.length ? 'var(--signal)' : 'var(--success)'}`, paddingLeft: 10 }}>
        <b>{s.accessibleOverflow.length ? t('prepublish.accessibleOverflow', { n: s.accessibleOverflow.length }) : t('d.k4.accOk')}</b>
        {s.accessibleOverflow.length ? (
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {s.accessibleOverflow.map((id) => (
              <li key={id}>
                {person(id)} <span className="pd-k">· {t('d.k4.accOverflowRow')}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {s.evList.length ? (
        <div style={{ borderLeft: '4px solid var(--accent)', paddingLeft: 10 }}>
          <b>{t('d.k4.evListTitle', { n: s.evList.length })}</b>
          <div className="pd-k">{t('d.k4.evListNote')}</div>
          <ol style={{ margin: '4px 0 0', paddingLeft: 22 }}>
            {evShown.map((id) => (
              <li key={id}>
                {person(id)} {tierNo(id) > 0 ? <span className="pd-k">· {t('d.k4.inTier', { n: tierNo(id) })}</span> : null}
              </li>
            ))}
          </ol>
          {s.evList.length > evShown.length ? (
            <button type="button" className="pd-btn dk-link" onClick={() => setAllEv(true)}>
              {t('d.rounds.showAll', { n: s.evList.length })}
            </button>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
