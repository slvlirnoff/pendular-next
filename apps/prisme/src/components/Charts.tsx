import { useRef, useState, type ReactNode } from 'react';
import type { CarPark } from '@pareto/reach/types';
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

/** People within reach by minutes allowed, one line per way of travelling. */
export function ReachChart({ series, D, label }: { series: Series[]; D: number; label: string }) {
  const { t, num } = useWords();
  const tip = useTip();
  const [at, setAt] = useState<number | null>(null);
  const W = 400, H = 210, L = 36, T = 10, R = 62, B = 24, pw = W - L - R, ph = H - T - B;
  const max = niceMax(Math.max(1, ...series.map((s) => s.cum[90]!)), 4);
  const X = (m: number): number => L + (m / 90) * pw;
  const Y = (v: number): number => T + ph - (v / max) * ph;
  // End labels, pushed apart where two lines end close together.
  const ends = series.map((s, i) => ({ i, y: Y(s.cum[90]!) })).sort((a, b) => a.y - b.y);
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
      {[0, 15, 30, 45, 60, 75, 90].map((m) => (
        <text key={m} x={X(m)} y={H - 6} textAnchor="middle">
          {m}
        </text>
      ))}
      <line x1={X(D)} x2={X(D)} y1={T} y2={T + ph} stroke="var(--text-subtle)" strokeWidth={1} />
      {series.map((s) => {
        const last = Math.min(90, s.until ?? 90);
        let d = '';
        for (let m = 0; m <= last; m++) d += `${m ? 'L' : 'M'}${X(m).toFixed(1)} ${Y(s.cum[m]!).toFixed(1)}`;
        return (
          <g key={s.end}>
            <path d={d} fill="none" stroke={`var(--${s.color})`} strokeWidth={2} strokeLinejoin="round" strokeLinecap={s.dashed ? 'butt' : 'round'} strokeDasharray={s.dashed ? '5 3' : undefined} />
            {last < 90 && <line x1={X(last)} x2={X(90)} y1={Y(s.cum[last]!)} y2={Y(s.cum[last]!)} stroke={`var(--${s.color})`} strokeWidth={2} strokeLinecap="round" strokeDasharray="0.1 5" />}
          </g>
        );
      })}
      {ends.map((e) => {
        const s = series[e.i]!;
        return (
          <g key={s.end}>
            <circle cx={X(90)} cy={Y(s.cum[90]!)} r={4} fill={`var(--${s.color})`} stroke="var(--surface)" strokeWidth={2} />
            <text className="lbl" x={X(90) + 8} y={e.y + 4}>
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
        onPointerMove={(ev) => {
          const b = ev.currentTarget.getBoundingClientRect();
          const m = Math.max(0, Math.min(90, Math.round(((ev.clientX - b.left) / b.width) * 90)));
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
}

/** Columns: people by class. */
export function Columns(p: ColumnsProps) {
  const { num, about } = useWords();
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
        return (
          <g key={i}>
            <path d={`M${x} ${T + ph}V${y + rr}q0 ${-rr} ${rr} ${-rr}h${bw - 2 * rr}q${rr} 0 ${rr} ${rr}V${T + ph}Z`} fill={`var(--${on ? 'm-pt' : 'cell-dim'})`} />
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
              x={L + i * slot}
              y={T}
              width={slot}
              height={ph}
              fill="transparent"
              onPointerMove={(ev) =>
                tip.show(
                  <>
                    <b>{p.tipOf(i)}</b>
                    {num(v)} {p.unit}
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
      {p.edges && p.labels.map((text, i) => (text !== '' ? <text key={`e${i}`} x={L + i * slot} y={H - 6} textAnchor="middle">{text}</text> : null))}
      <title>{`${p.label}: ${p.values.map((v) => about(v)).join(', ')}`}</title>
    </svg>
  );
}

/** Shares by class: one bar, and the classes with their figures under it. */
export function RatioBar({ values, names, colors, unit }: { values: number[]; names: string[]; colors: Swatch[]; unit: string }) {
  const { num, about } = useWords();
  const tip = useTip();
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="ratio-bar" role="img" aria-label={names.map((n, i) => `${n}: ${share(values[i]!, total)}`).join(', ')}>
        {values.map((v, i) =>
          v > 0 ? (
            <span
              key={i}
              style={{ flex: v, background: `var(--${colors[i]})` }}
              onPointerMove={(ev) =>
                tip.show(
                  <>
                    <b>{names[i]}</b>
                    {num(v)} {unit}, {share(v, total)}
                  </>,
                  ev.clientX,
                  ev.clientY,
                )
              }
              onPointerLeave={tip.hide}
            />
          ) : null,
        )}
      </div>
      <div className="rows">
        {values.map((v, i) => (
          <div className="r" key={i}>
            {sw(colors[i]!)}
            <span>{names[i]}</span>
            <span className="v">{about(v)}</span>
            <span className="p">{share(v, total)}</span>
          </div>
        ))}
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
export function ParkCard({ hue, car, pt, pool, D, rows, rowsTitle, picked, onPick }: { hue: 'a' | 'k'; car: number; pt: number; pool: number; D: number; rows: ParkRow[]; rowsTitle: string; picked: number | null; onPick: (index: number | null) => void }) {
  const { t, num, about } = useWords();
  const tip = useTip();
  const max = Math.max(1, ...rows.map((x) => x.car + x.pt));
  const c1 = `${hue}1` as Swatch;
  const c2 = `${hue}2` as Swatch;
  const stat = (c: Swatch, label: string, v: number): ReactNode => (
    <div className="stat">
      <span className="key">
        {sw(c)}
        {label}
      </span>
      <b>{about(v)}</b>
      <small>{share(v, pool)}</small>
    </div>
  );
  return (
    <div className="duo">
      <div>
        <h4>{t('parks.of', { n: about(pool), d: D })}</h4>
        {stat(c1, t('gain.car'), car)}
        {stat(c2, t('gain.pt'), pt)}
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
                className={`r${x.index === picked ? ' is-picked' : ''}`}
                key={x.index}
                role="button"
                tabIndex={0}
                aria-pressed={x.index === picked}
                onClick={() => onPick(x.index === picked ? null : x.index)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onPick(x.index === picked ? null : x.index);
                  }
                }}
                onPointerMove={(ev) => tip.show(<ParkTip row={x} />, ev.clientX, ev.clientY)}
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
export function ParkTip({ row }: { row: ParkRow }) {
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
    </>
  );
}

/** The figures of the line chart as a table. */
export function FigureTable({ series, title }: { series: Series[]; title: string }) {
  const { t, num } = useWords();
  const at = [15, 30, 45, 60, 90];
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
