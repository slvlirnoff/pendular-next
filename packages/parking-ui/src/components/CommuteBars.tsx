import type { CommuteMode, CommuteRecord } from '@pareto/parking/fixtures';

export type CommuteMeasure = 'minutes' | 'yearlyChf' | 'co2KgPerYear';

/**
 * Ways to commute side by side, one bar each, for one measure (E2, A2). Bars share a scale;
 * the current mode is drawn in the accent, the others in a lighter tone; values are written.
 */
export function CommuteBars({
  record,
  measure,
  labels,
  format,
  current,
}: {
  record: CommuteRecord;
  measure: CommuteMeasure;
  labels: Partial<Record<CommuteMode, string>>;
  format: (v: number) => string;
  current?: CommuteMode | null;
}) {
  const rows = (Object.entries(record.modes) as [CommuteMode, CommuteRecord['modes'][CommuteMode]][])
    .filter(([m, f]) => f && labels[m])
    .map(([m, f]) => ({ m, v: f![measure] }))
    .sort((a, b) => a.v - b.v);
  const max = Math.max(1, ...rows.map((r) => r.v));
  return (
    <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map((r) => (
        <div role="listitem" key={r.m} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 84px', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: r.m === current ? 600 : 400 }}>{labels[r.m]}</span>
          <span className="pd-bar" aria-hidden="true">
            <span style={{ width: `${(r.v / max) * 100}%`, background: r.m === current ? 'var(--accent)' : 'var(--seq-2)' }} />
          </span>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{format(r.v)}</span>
        </div>
      ))}
    </div>
  );
}
