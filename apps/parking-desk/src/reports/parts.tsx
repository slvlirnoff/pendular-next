/** Small pieces the four report screens share: toggle, hover tip, stacked bar, legend, CSV button. */
import { useCallback, useState, type ReactNode } from 'react';
import { useApi } from '@pareto/parking-ui';
import type { Api, CallArgs, RouteKey } from '@pareto/parking/contract';
import { downloadText, MODE_COLOR, type FoldedPart } from './model.js';
import { useRt } from './i18n.js';

/** A row of toggle buttons (one choice). */
export function Toggle<V extends string>({ value, options, onChange, label }: { value: V; options: { v: V; label: string }[]; onChange(v: V): void; label: string }) {
  return (
    <span className="pd-seg rp-toggle" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={o.v === value} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </span>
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
                <b>{t(`r.mode.${p.mode}`)}</b>: {p.pct}% · {t('r.people', { n: p.count })}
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

/** A button that calls a CSV route and saves the answer as a file. */
export function CsvButton<K extends RouteKey>({ route, args, file, children, primary }: { route: K; args: CallArgs<K>; file: string; children: ReactNode; primary?: boolean }) {
  const { client } = useApi();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
      <button
        type="button"
        className={`pd-btn${primary ? ' pri' : ''}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            const text = (await client.call(route, args)) as Api[K]['res'];
            downloadText(file, typeof text === 'string' ? text : JSON.stringify(text));
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {children}
      </button>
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
