import { fmtChf, type Lang } from '@pareto/parking';

/** "CHF 1’480" in every language (Swiss style, R4); negatives with a true minus; optional sign. */
export function formatChf(v: number, _lang: Lang, opts: { sign?: boolean; decimals?: number } = {}): string {
  return fmtChf(v, { decimals: opts.decimals ?? 0, ...(opts.sign ? { sign: true } : {}) });
}

export function Money({ chf, lang, sign, per }: { chf: number; lang: Lang; sign?: boolean; per?: string }) {
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums', color: chf < 0 ? 'var(--signal)' : undefined, whiteSpace: 'nowrap' }}>
      {formatChf(chf, lang, { sign })}
      {per ? <span className="pd-k"> {per}</span> : null}
    </span>
  );
}
