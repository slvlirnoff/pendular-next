import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { FIELD_MAX_MIN as END, type CarPark } from '@pareto/reach/types';
import { share, useWords } from '../i18n/index.js';
import type { Swatch } from '../lib/palette.js';
import { useTip } from './Tip.js';

/** An axis tick, exact: "1.25K", "500K", "1.5M". */
const tick = (v: number): string => (v >= 1e6 ? `${parseFloat((v / 1e6).toFixed(2))}M` : v >= 1000 ? `${parseFloat((v / 1000).toFixed(2))}K` : String(Math.round(v)));
/** A value over its column, short: "129K", "9.4K", "519". */
const short = (v: number): string => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 10_000 ? `${Math.round(v / 1000)}K` : v >= 1000 ? `${parseFloat((v / 1000).toFixed(1))}K` : String(Math.round(v)));
/** The top of an axis cut in `parts`: the first step of 1, 2, 2.5 or 5 times a power of ten (whole numbers only) that holds the value. */
export function niceMax(v: number, parts: number): number {
  for (let p = 1; ; p *= 10) for (const m of [1, 2, 2.5, 5]) if (Number.isInteger(m * p) && m * p * parts >= v) return m * p * parts;
}
const sw = (c: Swatch): ReactNode => <span className="sw" style={{ background: `var(--${c})` }} />;

/** What makes a bar, a segment or a row a button that adds it to the selection or takes it out. */
const pressable = (pressed: boolean, label: string, act: () => void, tip: { hide: () => void }) => {
  // What the tip said about the click is no longer true after it.
  const toggle = (): void => {
    tip.hide();
    act();
  };
  return {
  role: 'button',
  tabIndex: 0,
  'aria-pressed': pressed,
  'aria-label': label,
  onClick: toggle,
  // The pointer does not leave a focus ring behind; the keyboard still reaches it.
  onMouseDown: (e: MouseEvent) => e.preventDefault(),
  onKeyDown: (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  },
  };
};

/** The name of a car park without what every one of them is called. */
export const parkName = (name: string): string => name.replace(/^P\+(Rail|R) /, '').replace(/ \(.*\)$/, '');

export function Chart({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="chart">
      <h3>{title}</h3>
      {sub && <p>{sub}</p>}
      {children}
    </section>
  );
}

export interface Series {
  color: Swatch;
  name: string;
  /** The short name at the end of the line. */
  end: string;
  cum: Float64Array;
  dashed?: boolean;
  /** The last minute the figures know: beyond, the line is only carried on, dotted. */
  until?: number;
}

/** People within reach by minutes allowed, one line per way of travelling. A click sets the minutes allowed. */
export function ReachChart({ series, D, label, onD }: { series: Series[]; D: number; label: string; onD: (minutes: number) => void }) {
  const { t, num } = useWords();
  const tip = useTip();
  const [at, setAt] = useState<number | null>(null);
  const W = 400, H = 210, L = 36, T = 10, R = 62, B = 24, pw = W - L - R, ph = H - T - B;
  const max = niceMax(Math.max(1, ...series.map((s) => s.cum[END]!)), 4);
  const X = (m: number): number => L + (m / END) * pw;
  const Y = (v: number): number => T + ph - (v / max) * ph;
  /** The minute under the pointer. */
  const minuteAt = (ev: { clientX: number; currentTarget: Element }): number => {
    const b = ev.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(END, Math.round(((ev.clientX - b.left) / b.width) * END)));
  };
  // End labels, pushed apart where two lines end close together.
  const ends = series.map((s, i) => ({ i, y: Y(s.cum[END]!) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k]!.y - ends[k - 1]!.y < 12) ends[k]!.y = ends[k - 1]!.y + 12;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {[0, 1, 2, 3, 4].map((i) => {
        const v = (max / 4) * i;
        return (
          <g key={i}>
            <line x1={L} x2={L + pw} y1={Y(v)} y2={Y(v)} stroke={`var(--${i ? 'grid' : 'axis'})`} />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end">
              {tick(v)}
            </text>
          </g>
        );
      })}
      {[0, 15, 30, 45, 60, 75, 90, 105, 120].map((m) => (
        <text key={m} x={X(m)} y={H - 6} textAnchor="middle">
          {m}
        </text>
      ))}
      <line x1={X(D)} x2={X(D)} y1={T} y2={T + ph} stroke="var(--text-subtle)" strokeWidth={1} />
      {series.map((s) => {
        const last = Math.min(END, s.until ?? END);
        let d = '';
        for (let m = 0; m <= last; m++) d += `${m ? 'L' : 'M'}${X(m).toFixed(1)} ${Y(s.cum[m]!).toFixed(1)}`;
        return (
          <g key={s.end}>
            <path d={d} fill="none" stroke={`var(--${s.color})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap={s.dashed ? 'butt' : 'round'} strokeDasharray={s.dashed ? '5 3' : undefined} />
            {last < END && <line x1={X(last)} x2={X(END)} y1={Y(s.cum[last]!)} y2={Y(s.cum[last]!)} stroke={`var(--${s.color})`} strokeWidth={2} strokeLinecap="round" strokeDasharray="0.1 5" />}
          </g>
        );
      })}
      {ends.map((e) => {
        const s = series[e.i]!;
        return (
          <g key={s.end}>
            <circle cx={X(END)} cy={Y(s.cum[END]!)} r={4} fill={`var(--${s.color})`} stroke="var(--surface)" strokeWidth={2} />
            <text className="lbl" x={X(END) + 8} y={e.y + 4}>
              {s.end}
            </text>
          </g>
        );
      })}
      {at !== null && <line x1={X(at)} x2={X(at)} y1={T} y2={T + ph} stroke="var(--text)" strokeWidth={1} />}
      <rect
        x={L}
        y={T}
        width={pw}
        height={ph}
        fill="transparent"
        style={{ cursor: 'pointer' }}
        onClick={(ev) => onD(minuteAt(ev))}
        onPointerMove={(ev) => {
          const m = minuteAt(ev);
          setAt(m);
          tip.show(
            <>
              <b>{t('within', { m })}</b>
              {series.map((s) => (
                <div key={s.end} className="tip-kv">
                  {sw(s.color)}
                  <span className="k">{s.name}</span> {num(s.cum[m]!)}
                </div>
              ))}
              <div className="k">{t('tip.setd')}</div>
            </>,
            ev.clientX,
            ev.clientY,
          );
        }}
        onPointerLeave={() => {
          setAt(null);
          tip.hide();
        }}
      />
    </svg>
  );
}

interface ColumnsProps {
  values: number[];
  labels: string[];
  label: string;
  /** What a column says under the pointer. */
  tipOf: (i: number) => string;
  /** Whether a column is within what the reader has set: the others are dimmed. */
  on?: (i: number) => boolean;
  /** Bins of a scale: named at their edges, not under the columns. */
  edges?: boolean;
  /** The value over each column. */
  values3?: boolean;
  unit: string;
  height?: number;
  /** The columns selected (their places), and what a click on one does. */
  picked: number[];
  onPick: (i: number) => void;
}

/** Columns: people by class. */
export function Columns(p: ColumnsProps) {
  const { t, num, about } = useWords();
  const tip = useTip();
  const W = 400, H = p.height ?? 150, L = 36, T = 16, B = 24, pw = W - L - 6, ph = H - T - B;
  const n = p.values.length;
  const max = niceMax(Math.max(1, ...p.values), 2);
  const slot = pw / n;
  const bw = Math.min(28, slot - 2);
  const Y = (v: number): number => T + ph - (v / max) * ph;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={p.label}>
      {[0, 1, 2].map((i) => {
        const v = (max / 2) * i;
        return (
          <g key={i}>
            <line x1={L} x2={L + pw} y1={Y(v)} y2={Y(v)} stroke={`var(--${i ? 'grid' : 'axis'})`} />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end">
              {tick(v)}
            </text>
          </g>
        );
      })}
      {p.values.map((v, i) => {
        const x = L + i * slot + (slot - bw) / 2;
        const y = Y(v);
        const hh = T + ph - y;
        const rr = Math.min(4, hh);
        const on = p.on ? p.on(i) : true;
        const picked = p.picked.includes(i);
        // An empty column can only be taken out of the selection.
        const can = v > 0 || picked;
        return (
          <g key={i}>
            <path d={`M${x} ${T + ph}V${y + rr}q0 ${-rr} ${rr} ${-rr}h${bw - 2 * rr}q${rr} 0 ${rr} ${rr}V${T + ph}Z`} fill={`var(--${on ? 'm-pt' : 'cell-dim'})`} opacity={p.picked.length > 0 && !picked ? 0.3 : 1} />
            {!p.edges && p.labels[i] !== '' && (
              <text x={L + i * slot + slot / 2} y={H - 6} textAnchor="middle">
                {p.labels[i]}
              </text>
            )}
            {p.values3 && v > 0 && (
              <text className="lbl" x={L + i * slot + slot / 2} y={y - 5} textAnchor="middle">
                {short(v)}
              </text>
            )}
            <rect
              className={can ? 'hit' : undefined}
              x={L + i * slot}
              y={T}
              width={slot}
              height={ph}
              rx={3}
              fill="transparent"
              {...(can ? pressable(picked, `${p.tipOf(i)}: ${num(v)} ${p.unit}`, () => p.onPick(i), tip) : {})}
              onPointerMove={(ev) =>
                tip.show(
                  <>
                    <b>{p.tipOf(i)}</b>
                    {num(v)} {p.unit}
                    {can && <div className="k">{t(picked ? 'tip.unslice' : 'tip.slice')}</div>}
                  </>,
                  ev.clientX,
                  ev.clientY,
                )
              }
              onPointerLeave={tip.hide}
            />
          </g>
        );
      })}
      {/* The last edge is the end of the drawing: its name ends there. */}
      {p.edges && p.labels.map((text, i) => (text !== '' ? <text key={`e${i}`} x={L + i * slot + (i === n ? 6 : 0)} y={H - 6} textAnchor={i === n ? 'end' : 'middle'}>{text}</text> : null))}
      <title>{`${p.label}: ${p.values.map((v) => about(v)).join(', ')}`}</title>
    </svg>
  );
}

/** Shares by class: one bar, and the classes with their figures under it. `picked`: the classes selected (their places); a click on a class adds it or takes it out. */
export function RatioBar({ values, names, colors, unit, picked, onPick }: { values: number[]; names: string[]; colors: Swatch[]; unit: string; picked: number[]; onPick: (i: number) => void }) {
  const { t, num, about } = useWords();
  const tip = useTip();
  const total = values.reduce((a, b) => a + b, 0);
  const dim = (i: number): number => (picked.length > 0 && !picked.includes(i) ? 0.3 : 1);
  const show = (i: number, x: number, y: number): void =>
    tip.show(
      <>
        <b>{names[i]}</b>
        {num(values[i]!)} {unit}, {share(values[i]!, total)}
        <div className="k">{t(picked.includes(i) ? 'tip.unslice' : 'tip.slice')}</div>
      </>,
      x,
      y,
    );
  return (
    <>
      <div className="ratio-bar" role="img" aria-label={names.map((n, i) => `${n}: ${share(values[i]!, total)}`).join(', ')}>
        {values.map((v, i) =>
          v > 0 ? (
            <span key={i} style={{ flex: v, background: `var(--${colors[i]})`, opacity: dim(i) }} onClick={() => { tip.hide(); onPick(i); }} onPointerMove={(ev) => show(i, ev.clientX, ev.clientY)} onPointerLeave={tip.hide} />
          ) : null,
        )}
      </div>
      <div className="rows">
        {values.map((v, i) => {
          const on = picked.includes(i);
          const can = v > 0 || on;
          return (
            <div className={`r${can ? ' can' : ''}${on ? ' is-picked' : ''}`} key={i} {...(can ? pressable(on, `${names[i]}: ${num(v)} ${unit}`, () => onPick(i), tip) : {})} onPointerMove={(ev) => can && show(i, ev.clientX, ev.clientY)} onPointerLeave={tip.hide}>
              <span className="sw" style={{ background: `var(--${colors[i]})`, opacity: dim(i) }} />
              <span>{names[i]}</span>
              <span className="v">{about(v)}</span>
              <span className="p">{share(v, total)}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

export interface ParkRow {
  /** Its place in the field's list of car parks. */
  index: number;
  park: CarPark;
  /** Faster than the car too, and faster than public transport only. */
  car: number;
  pt: number;
  /** Where it is the fastest of the car parks (city car parks, counted each on its own). */
  best?: number;
}

/**
 * A kind of car park in two parts: who gains in all, by class, and the car parks one by one with
 * a two-colour bar. The spaces of a car park and its time to the site show under the pointer.
 */
export function ParkCard({ hue, car, pt, pool, D, rows, rowsTitle, picked, onPick, classes, onClass }: { hue: 'a' | 'k'; car: number; pt: number; pool: number; D: number; rows: ParkRow[]; rowsTitle: string; /** The car parks selected (their index), and the classes selected (0 faster than the car, 1 than public transport only). */ picked: number[]; onPick: (index: number) => void; classes: number[]; onClass: (i: number) => void }) {
  const { t, num, about } = useWords();
  const tip = useTip();
  const max = Math.max(1, ...rows.map((x) => x.car + x.pt));
  const c1 = `${hue}1` as Swatch;
  const c2 = `${hue}2` as Swatch;
  const stat = (i: number, c: Swatch, label: string, v: number): ReactNode => {
    const on = classes.includes(i);
    const can = v > 0 || on;
    return (
      <div
        className={`stat${can ? ' can' : ''}${on ? ' is-picked' : ''}`}
        style={{ opacity: classes.length > 0 && !on ? 0.45 : 1 }}
        {...(can ? pressable(on, `${label}: ${num(v)}`, () => onClass(i), tip) : {})}
        onPointerMove={(ev) => can && tip.show(<div className="k">{t(on ? 'tip.unslice' : 'tip.slice')}</div>, ev.clientX, ev.clientY)}
        onPointerLeave={tip.hide}
      >
        <span className="key">
          {sw(c)}
          {label}
        </span>
        <b>{about(v)}</b>
        <small>{share(v, pool)}</small>
      </div>
    );
  };
  return (
    <div className="duo">
      <div>
        {stat(0, c1, t('gain.car'), car)}
        {stat(1, c2, t('gain.pt'), pt)}
      </div>
      <div>
        <h4>{rowsTitle}</h4>
        {rows.length === 0 ? (
          <p>{t('parks.none')}</p>
        ) : (
          <div className="parks">
            <div className="r head">
              <span />
              <span>
                {sw(c1)}
                {t('col.car')}
              </span>
              <span>
                {sw(c2)}
                {t('col.pt')}
              </span>
            </div>
            {rows.map((x) => (
              <div
                className={`r${picked.includes(x.index) ? ' is-picked' : ''}`}
                key={x.index}
                {...pressable(picked.includes(x.index), parkName(x.park.name), () => onPick(x.index), tip)}
                onPointerMove={(ev) => tip.show(<ParkTip row={x} hint={picked.includes(x.index) ? 'tip.unslice' : 'tip.slice'} />, ev.clientX, ev.clientY)}
                onPointerLeave={tip.hide}
              >
                <span>{parkName(x.park.name)}</span>
                <span>{about(x.car)}</span>
                <span>{about(x.pt)}</span>
                <div className="bar" role="img" aria-label={`${t('gain.car')}: ${num(x.car)}, ${t('gain.pt')}: ${num(x.pt)}`}>
                  {x.car > 0 && <i style={{ width: `${Math.max(0.8, (x.car / max) * 100)}%`, background: `var(--${c1})` }} />}
                  {x.pt > 0 && <i style={{ width: `${Math.max(0.8, (x.pt / max) * 100)}%`, background: `var(--${c2})` }} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** What a car park says under the pointer, in the list and on the map. */
export function ParkTip({ row, hint }: { row: ParkRow; hint?: 'tip.slice' | 'tip.unslice' }) {
  const { t, num, about } = useWords();
  const p = row.park;
  return (
    <>
      <b>{parkName(p.name)}</b>
      <div>{p.capacity == null ? t('park.unknown') : t('park.spaces', { n: p.capacity }).replace(String(p.capacity), num(p.capacity))}</div>
      <div>{t('park.onward', { n: p.onward })}</div>
      <div className="tip-kv">
        <span className="k">{t('gain.car')}</span> {num(row.car)}
      </div>
      <div className="tip-kv">
        <span className="k">{t('gain.pt')}</span> {num(row.pt)}
      </div>
      {row.best !== undefined && row.best > 0 && <div className="k">{t('park.fastest', { n: about(row.best) })}</div>}
      {hint && <div className="k">{t(hint)}</div>}
    </>
  );
}

/** The figures of the line chart as a table. */
export function FigureTable({ series, title }: { series: Series[]; title: string }) {
  const { t, num } = useWords();
  const at = [15, 30, 45, 60, 90, 120];
  const anchor = useRef<HTMLDetailsElement>(null);
  return (
    <details className="table" ref={anchor}>
      <summary>{t('table')}</summary>
      <div className="tbl-scroll">
        <table>
          <thead>
            <tr>
              <th>{title}</th>
              {at.map((m) => (
                <th key={m} className="num">
                  {t('min', { n: m })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {series.map((s) => (
              <tr key={s.end}>
                <td>{s.name}</td>
                {at.map((m) => (
                  <td key={m} className="num">
                    {num(s.cum[m]!)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
