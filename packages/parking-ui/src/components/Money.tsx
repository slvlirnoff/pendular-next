import type { Lang } from '@pareto/parking';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-CH' };

/** "CHF 1,480" in the page's language; negatives with a true minus; optional sign and unit. */
export function formatChf(v: number, lang: Lang, opts: { sign?: boolean; decimals?: number } = {}): string {
  const n = new Intl.NumberFormat(LOCALE[lang], { minimumFractionDigits: opts.decimals ?? 0, maximumFractionDigits: opts.decimals ?? 0 }).format(Math.abs(v));
  const s = v < 0 ? '−' : opts.sign && v > 0 ? '+' : '';
  return `${s}CHF ${n}`;
}

export function Money({ chf, lang, sign, per }: { chf: number; lang: Lang; sign?: boolean; per?: string }) {
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums', color: chf < 0 ? 'var(--signal)' : undefined, whiteSpace: 'nowrap' }}>
      {formatChf(chf, lang, { sign })}
      {per ? <span className="pd-k"> {per}</span> : null}
    </span>
  );
}
