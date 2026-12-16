import { fmtChf, fmtDecimal, type Lang } from '@pareto/parking';

/** "CHF 1’480" in every language (Swiss style, R4); negatives with a true minus; optional sign. */
export function formatChf(v: number, _lang: Lang, opts: { sign?: boolean; decimals?: number } = {}): string {
  return fmtChf(v, { decimals: opts.decimals ?? 0, ...(opts.sign ? { sign: true } : {}) });
}

export function Money({ chf, lang, sign, per, decimals }: { chf: number; lang: Lang; sign?: boolean; per?: string; decimals?: number }) {
  return (
    <span className="pd-nw" style={{ fontVariantNumeric: 'tabular-nums', color: chf < 0 ? 'var(--signal)' : undefined }}>
      {formatChf(chf, lang, { sign, ...(decimals !== undefined ? { decimals } : {}) })}
      {per ? <span className="pd-k"> {per}</span> : null}
    </span>
  );
}

/** A number on one line in Swiss style ("1’944", "2.5"), with an optional unit after it ("km", "%"). */
export function Num({ n, digits = 1, unit }: { n: number; digits?: number; unit?: string }) {
  return (
    <span className="pd-nw" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {fmtDecimal(n, digits)}
      {unit ? `\u00a0${unit}` : null}
    </span>
  );
}
