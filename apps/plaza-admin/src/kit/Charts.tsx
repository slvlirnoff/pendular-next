/**
 * Charts drawn as plain SVG in the design system's colours: stacked bars per day, horizontal bars,
 * the basket funnel and a weekday × hour heatmap. Each mark has a hover tooltip; series keep a
 * fixed colour (train, shuttle, pass) whatever the filter.
 */
import { useState, type ReactNode } from 'react';

export const SERIES = {
  train: 'var(--series-train)',
  ondemand: 'var(--series-ondemand)',
  pass: 'var(--series-pass)',
} as const;

interface Tip { x: number; y: number; body: ReactNode }
function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const el = tip ? <div className="tip" style={{ left: tip.x, top: tip.y }}>{tip.body}</div> : null;
  const on = (body: ReactNode) => ({
    onMouseEnter: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, body }),
    onMouseMove: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, body }),
    onMouseLeave: () => setTip(null),
  });
  return { el, on };
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => <span key={i.label}><i style={{ background: i.color }} />{i.label}</span>)}
    </div>
  );
}

/** Stacked columns, one per x; `series` in fixed order, stacked bottom up. */
export function StackedBars<K extends string>({ data, series, xLabel, fmt, height = 220 }: {
  data: ({ x: string } & Record<K, number>)[];
  series: { key: K; label: string; color: string }[];
  xLabel: (x: string) => string;
  fmt: (v: number) => string;
  height?: number;
}) {
  const { el, on } = useTip();
  const W = 760, H = height, L = 56, B = 22, T = 8;
  const max = niceMax(Math.max(0, ...data.map((d) => series.reduce((s, k) => s + (d[k.key] ?? 0), 0))));
  const n = Math.max(1, data.length);
  const step = (W - L) / n;
  const bw = Math.max(2, Math.min(28, step * 0.7));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.ceil(n / 10);
  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.label).join(', ')}>
        <g className="grid">{ticks.map((v) => <line key={v} x1={L} x2={W} y1={y(v)} y2={y(v)} />)}</g>
        <g className="axis">
          {ticks.map((v) => <text key={v} x={L - 8} y={y(v) + 4} textAnchor="end">{fmt(v)}</text>)}
          {data.map((d, i) => (i % every === 0 ? <text key={d.x} x={L + step * i + step / 2} y={H - 6} textAnchor="middle">{xLabel(d.x)}</text> : null))}
        </g>
        {data.map((d, i) => {
          let acc = 0;
          const total = series.reduce((s, k) => s + (d[k.key] ?? 0), 0);
          const x = L + step * i + (step - bw) / 2;
          const segs = series.filter((s) => (d[s.key] ?? 0) > 0);
          return (
            <g key={d.x} className="bar-col" {...on(<><b>{xLabel(d.x)}</b><br />{series.map((s) => <span key={s.key}>{s.label}: {fmt(d[s.key] ?? 0)}<br /></span>)}<b>{fmt(total)}</b></>)}>
              <rect x={L + step * i} y={T} width={step} height={H - T - B} fill="transparent" />
              {segs.map((s, j) => {
                const v = d[s.key] ?? 0;
                const y0 = y(acc), y1 = y(acc + v);
                acc += v;
                const top = j === segs.length - 1;
                const h = Math.max(0, y0 - y1 - (top ? 0 : 2));
                return top ? (
                  <path key={s.key} d={`M${x},${y0} V${y1 + Math.min(4, h)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 V${y0} Z`} fill={s.color} />
                ) : (
                  <rect key={s.key} x={x} y={y1 + 2} width={bw} height={h} fill={s.color} />
                );
              })}
            </g>
          );
        })}
      </svg>
      {el}
    </div>
  );
}

/** Horizontal bars with the value at the end. */
export function HBars({ rows, fmt, color = 'var(--series-train)' }: { rows: { label: string; value: number; detail?: string; color?: string }[]; fmt: (v: number) => string; color?: string }) {
  const { el, on } = useTip();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="stack-8">
      {rows.map((r) => (
        <div key={r.label} className="funnel-row" {...on(<><b>{r.label}</b><br />{fmt(r.value)}{r.detail ? <><br />{r.detail}</> : null}</>)}>
          <div className="row"><span className="grow">{r.label}</span><span className="num muted">{fmt(r.value)}{r.detail ? ` · ${r.detail}` : ''}</span></div>
          <div className="funnel"><div className="bar" style={{ height: 8 }}><span style={{ width: `${(r.value / max) * 100}%`, background: r.color ?? color }} /></div></div>
        </div>
      ))}
      {el}
    </div>
  );
}

/** The basket funnel: one bar per step, the drop from the step before under it. */
export function Funnel({ steps, fmt, dropLabel }: { steps: { label: string; value: number }[]; fmt: (v: number) => string; dropLabel: (pct: string) => string }) {
  const { el, on } = useTip();
  const first = steps[0]?.value || 1;
  return (
    <div className="funnel">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1]!.value : 0;
        const drop = i && prev ? 1 - s.value / prev : 0;
        return (
          <div key={s.label} className="stack-8">
            {i > 0 && <div className="drop">{dropLabel(`${Math.round(drop * 100)} %`)}</div>}
            <div className="step" {...on(<><b>{s.label}</b><br />{fmt(s.value)} · {Math.round((s.value / first) * 100)} %</>)}>
              <span>{s.label}</span>
              <div className="bar"><span style={{ width: `${(s.value / first) * 100}%` }} /></div>
              <span className="num">{fmt(s.value)} <span className="subtle">{Math.round((s.value / first) * 100)} %</span></span>
            </div>
          </div>
        );
      })}
      {el}
    </div>
  );
}

const SEQ = ['var(--bg-alt)', 'var(--seq-100)', 'var(--seq-200)', 'var(--seq-300)', 'var(--seq-400)', 'var(--seq-500)', 'var(--seq-600)', 'var(--seq-700)'];
/** Weekday (rows, 1 = Monday) × hour (columns), one blue ramp light → dark. */
export function Heatmap({ cells, dayLabel, fmt }: { cells: { dow: number; hour: number; n: number }[]; dayLabel: (d: number) => string; fmt: (n: number) => string }) {
  const { el, on } = useTip();
  const max = Math.max(1, ...cells.map((c) => c.n));
  const at = new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c.n]));
  return (
    <div>
      <div className="heat" role="img" aria-label="heatmap">
        <span />
        {Array.from({ length: 24 }, (_, h) => <span key={h}>{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>)}
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <div key={d} style={{ display: 'contents' }}>
            <span>{dayLabel(d)}</span>
            {Array.from({ length: 24 }, (_, h) => {
              const n = at.get(`${d}-${h}`) ?? 0;
              const k = n ? 1 + Math.min(SEQ.length - 2, Math.floor((n / max) * (SEQ.length - 2))) : 0;
              return <div key={h} className="c" style={{ background: SEQ[k] }} {...on(<><b>{dayLabel(d)} {String(h).padStart(2, '0')}:00</b><br />{fmt(n)}</>)} />;
            })}
          </div>
        ))}
      </div>
      {el}
    </div>
  );
}
