/** Small pieces the four report screens share: toggle, hover tip, stacked bar, legend, CSV button. */
import { useCallback, useState, type ReactNode } from 'react';
import { fmtLocalStamp, href, Segmented, Tabs, useApi } from '@pareto/parking-ui';
import { exportNeedsReason, type CallArgs, type RouteKey } from '@pareto/parking/contract';
import { downloadBytes, downloadText, MODE_COLOR, type FoldedPart } from './model.js';
import { useRt } from './i18n.js';
import { useAskReason } from '../components/ReasonPrompt.js';

/** A row of toggle buttons (one choice). */
export function Toggle<V extends string>({ value, options, onChange, label }: { value: V; options: { v: V; label: string }[]; onChange(v: V): void; label: string }) {
  return (
    // Layout round 2 (M5): the shared Segmented look, not a report-only switch.
    <Segmented size="s" label={label} value={value} onChange={(v) => onChange(v as V)} items={options.map((o) => ({ id: o.v, label: o.label }))} />
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="rp-field">
      <span className="pd-k">{label}</span>
      {children}
    </label>
  );
}

/** A tooltip that follows the pointer; marks call show/hide. */
export function useTip(): { tip: ReactNode; on(text: ReactNode): { onMouseMove(e: React.MouseEvent): void; onMouseLeave(): void; onFocus(e: React.FocusEvent): void; onBlur(): void } } {
  const [s, set] = useState<{ x: number; y: number; text: ReactNode } | null>(null);
  const on = useCallback(
    (text: ReactNode) => ({
      onMouseMove: (e: React.MouseEvent) => set({ x: e.clientX, y: e.clientY, text }),
      onMouseLeave: () => set(null),
      onFocus: (e: React.FocusEvent) => {
        const r = (e.target as Element).getBoundingClientRect();
        set({ x: r.left + r.width / 2, y: r.top, text });
      },
      onBlur: () => set(null),
    }),
    [],
  );
  const tip = s ? (
    <div className="rp-tip" role="tooltip" style={{ left: Math.min(s.x + 12, window.innerWidth - 280), top: s.y + 14 }}>
      {s.text}
    </div>
  ) : null;
  return { tip, on };
}

/** A split label of the contract (W7: an allocation or survey key) in words; unknown labels as they come. */
export function labelText(t: (k: string) => string, label: string): string {
  const s = t(`r.label.${label}`);
  return s === `r.label.${label}` ? label : s;
}

/** One 100% bar of folded mode parts, with a legend under it that names every part. */
export function StackBar({ parts, label }: { parts: FoldedPart[]; label: string }) {
  const { t } = useRt();
  const { tip, on } = useTip();
  return (
    <div className="rp-stack-wrap">
      <div className="rp-stack" role="img" aria-label={`${label}: ${parts.map((p) => `${t(`r.mode.${p.mode}`)} ${p.pct}%`).join(', ')}`}>
        {parts.map((p) => (
          <span
            key={p.mode}
            tabIndex={0}
            style={{ flex: `${p.pct} 1 0`, background: MODE_COLOR[p.mode] }}
            {...on(
              <>
                <b>{t(`r.mode.${p.mode}`)}</b>: {p.pct}% · {t('r.people', { n: p.count > 0 && p.count < 1 ? Math.round(p.count * 10) / 10 : Math.round(p.count) })}
                {p.labels.length > 1 ? <div className="pd-k">{p.labels.map((x) => labelText(t, x)).join(', ')}</div> : null}
              </>,
            )}
          >
            {p.pct >= 8 ? <i style={p.mode === 'none' ? { color: 'var(--text)', textShadow: 'none' } : undefined}>{Math.round(p.pct)}%</i> : null}
          </span>
        ))}
      </div>
      <div className="rp-legend">
        {parts.map((p) => (
          <span key={p.mode}>
            <span className="rp-sw" style={{ background: MODE_COLOR[p.mode] }} />
            {t(`r.mode.${p.mode}`)} {p.pct}%
          </span>
        ))}
      </div>
      {tip}
    </div>
  );
}

export function Swatch({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span>
      <span className="rp-sw" style={{ background: color }} />
      {children}
    </span>
  );
}

/**
 * A button that downloads a file route (XLSX, PDF) and, when `csv` is given, a small secondary
 * link to the same data as CSV (T10: XLSX first, CSV kept behind a secondary link).
 */
export function FileButton<K extends RouteKey, C extends RouteKey>({
  route,
  args,
  file,
  children,
  primary,
  disabled,
  title,
  csv,
  small,
}: {
  /** 28 px, for card heads and rows. */
  small?: boolean;
  route: K;
  args: CallArgs<K>;
  file: string;
  children: ReactNode;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  csv?: { route: C; args: CallArgs<C>; file: string };
}) {
  const { client } = useApi();
  const { t } = useRt();
  const askReason = useAskReason();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // R2 (run 5 C-04): a file with personal data that leaves the tool says why, like the audit log's export;
  // the reason goes to the log. Anonymous reports download straight away (still logged as exports).
  const get = async (fn: (reason: string | undefined) => Promise<void>, name: string, r: RouteKey) => {
    setErr(null);
    let reason: string | undefined;
    if (exportNeedsReason(r)) {
      reason = (await askReason({ title: t('d.x.why', { file: name }), note: t('d.x.whyNote'), go: t('d.x.go') })) || undefined;
      if (!reason) return;
    }
    setBusy(true);
    try {
      await fn(reason);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          className={`pd-btn${small ? ' pd-btn-s' : ''}${primary ? ' pri' : ''}`}
          disabled={busy || disabled}
          title={title}
          onClick={() =>
            get(async (reason) => {
              const f = await client.download(route, { ...args, reason });
              downloadBytes(file, f.bytes, f.contentType);
            }, file, route)
          }
        >
          {children}
        </button>
        {csv ? (
          <button
            type="button"
            className="pd-link pd-k"
            style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
            disabled={busy}
            title={t('r.csvTitle')}
            onClick={() =>
              get(async (reason) => {
                const text = (await client.call(csv.route, { ...csv.args, reason })) as unknown;
                downloadText(csv.file, typeof text === 'string' ? text : JSON.stringify(text));
              }, csv.file, csv.route)
            }
          >
            {t('r.csv')}
          </button>
        ) : null}
      </span>
      {err ? <span className="pd-error pd-k">{err}</span> : null}
    </span>
  );
}

/** A heading row for a card: title on the left, a note or actions on the right. */
export function CardHead({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="rp-cardhead">
      <h2>{title}</h2>
      {note ? <span className="pd-k">{note}</span> : null}
      {children}
    </div>
  );
}

/** G7: Finance and Payroll are two tabs of one screen (each keeps its path). */
export function FinanceTabs({ value }: { value: 'finance' | 'payroll' }) {
  const { t } = useRt();
  return (
    <Tabs
      label={t('d.nav.finance')}
      value={value}
      items={[
        { id: 'finance', label: t('r.fin.tabFinance'), href: href('finance') },
        { id: 'payroll', label: t('d.nav.payroll'), href: href('payroll') },
      ]}
    />
  );
}

/**
 * Cyprien 15 Dec: when the figures shown were computed (the API shows the last ones at once and computes
 * again after a change), and a link that waits for new ones.
 */
export function FiguresAt({ at, onRefresh, busy }: { at?: string | undefined; onRefresh: () => void; busy?: boolean }) {
  const { t, lang } = useRt();
  if (!at) return null;
  return (
    <>
      {' · '}
      {t('r.figuresAt', { when: fmtLocalStamp(at, lang) })}
      {' · '}
      <button type="button" className="pd-linkbtn" disabled={busy} onClick={onRefresh}>
        {t('r.refresh')}
      </button>
    </>
  );
}
