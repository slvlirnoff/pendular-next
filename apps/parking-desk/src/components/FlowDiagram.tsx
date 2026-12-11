/**
 * PF1: draws a process flow of @pareto/parking `flows.ts` (grid of nodes and routed edges) as SVG.
 * Texts are TextRefs (keys `flow.*`), shown in the desk's language and wrapped to the box width.
 */
import { useId } from 'react';
import { useI18n } from '@pareto/parking-ui';
import type { Flow, FlowEdge, FlowNode } from '@pareto/parking';
import { tr } from '../lib/task.js';

const CW = 186;
const RH = 84;
const BW = 150;
const PAD = 18;
const TOP = 34;
const LINE = 14;

/** Splits a text into lines of at most `max` characters, at most `rows` lines (the last one cut with …). */
export function wrap(text: string, max: number, rows = 4): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= max) cur += ` ${w}`;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  if (out.length > rows) {
    const keep = out.slice(0, rows);
    keep[rows - 1] = `${keep[rows - 1]!.slice(0, max - 1)}…`;
    return keep;
  }
  return out;
}

interface Box extends FlowNode {
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

type Pt = [number, number];

function boxOf(n: FlowNode, text: string): Box {
  const w = (n.w ?? 1) * CW - (CW - BW);
  const lines = wrap(text, Math.floor(w / 6.9));
  const h = Math.max(40, 16 + lines.length * LINE);
  const x = PAD + n.c * CW;
  const y = TOP + n.r * RH + (RH - 20 - h) / 2;
  return { ...n, lines, x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

function route(a: Box, b: Box, e: FlowEdge): Pt[] {
  let via = e.via;
  let k = 0;
  const side = (n: Box, s: 'l' | 'r' | 't' | 'b'): Pt => {
    const off = k++ === 0 ? (e.so ?? 0) : (e.eo ?? 0);
    if (s === 'l') return [n.x, n.cy + off];
    if (s === 'r') return [n.x + n.w, n.cy + off];
    if (s === 't') return [n.cx + off, n.y];
    return [n.cx + off, n.y + n.h];
  };
  if (!via) via = Math.abs(a.cy - b.cy) < 2 ? 'h' : Math.abs(a.cx - b.cx) < 2 ? 'v' : 'hv';
  const G = 22;
  switch (via) {
    case 'h':
      return a.cx < b.cx ? [side(a, 'r'), side(b, 'l')] : [side(a, 'l'), side(b, 'r')];
    case 'v':
      return a.cy < b.cy ? [side(a, 'b'), side(b, 't')] : [side(a, 't'), side(b, 'b')];
    case 'hv': {
      const s = side(a, a.cx < b.cx ? 'r' : 'l');
      const t = side(b, a.cy < b.cy ? 't' : 'b');
      return [s, [t[0], s[1]], t];
    }
    case 'vh': {
      const s = side(a, a.cy < b.cy ? 'b' : 't');
      const t = side(b, a.cx < b.cx ? 'l' : 'r');
      return [s, [s[0], t[1]], t];
    }
    case 'vhv': {
      const s = side(a, a.cy < b.cy ? 'b' : 't');
      const t = side(b, a.cy < b.cy ? 't' : 'b');
      const my = (s[1] + t[1]) / 2 + (e.mx ?? 0);
      return [s, [s[0], my], [t[0], my], t];
    }
    case 'hvh': {
      const s = side(a, a.cx < b.cx ? 'r' : 'l');
      const t = side(b, a.cx < b.cx ? 'l' : 'r');
      const mx = (s[0] + t[0]) / 2 + (e.mx ?? 0);
      return [s, [mx, s[1]], [mx, t[1]], t];
    }
    case 'R':
    case 'L': {
      const s = side(a, via === 'R' ? 'r' : 'l');
      const t = side(b, via === 'R' ? 'r' : 'l');
      const x = via === 'R' ? Math.max(s[0], t[0]) + G : Math.min(s[0], t[0]) - G;
      return [s, [x, s[1]], [x, t[1]], t];
    }
    default: {
      const s = side(a, via === 'B' ? 'b' : 't');
      const t = side(b, via === 'B' ? 'b' : 't');
      const y = via === 'B' ? Math.max(s[1], t[1]) + G : Math.min(s[1], t[1]) - G;
      return [s, [s[0], y], [t[0], y], t];
    }
  }
}

/** Where an edge's label goes: the middle of its longest segment, horizontal ones preferred. */
function labelAt(p: Pt[]): { x: number; y: number; anchor: 'middle' | 'start' } {
  let best = -1;
  let bi = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const [x1, y1] = p[i]!;
    const [x2, y2] = p[i + 1]!;
    const horiz = Math.abs(y2 - y1) < 1;
    const d = Math.hypot(x2 - x1, y2 - y1) + (horiz && Math.abs(x2 - x1) >= 70 ? 10000 : 0);
    if (d > best) {
      best = d;
      bi = i;
    }
  }
  const [x1, y1] = p[bi]!;
  const [x2, y2] = p[bi + 1]!;
  const horiz = Math.abs(y1 - y2) < 1;
  return horiz ? { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 6, anchor: 'middle' } : { x: (x1 + x2) / 2 + 6, y: (y1 + y2) / 2 + 4, anchor: 'start' };
}

function Shape({ b }: { b: Box }) {
  const { x, y, w, h, kind } = b;
  const cls = `dk-fl-n dk-fl-n-${kind}`;
  const ty = b.cy - ((b.lines.length - 1) * LINE) / 2 + 4;
  const tx = b.cx + (kind === 'cfg' ? 2 : 0);
  return (
    <g>
      {kind === 'start' ? (
        <rect className={cls} x={x} y={y} width={w} height={h} rx={h / 2} />
      ) : kind === 'dec' ? (
        <polygon className={cls} points={`${x + 10},${y} ${x + w - 10},${y} ${x + w},${y + h / 2} ${x + w - 10},${y + h} ${x + 10},${y + h} ${x},${y + h / 2}`} />
      ) : (
        <rect className={cls} x={x} y={y} width={w} height={h} rx={kind === 'ok' || kind === 'wait' || kind === 'end' ? 8 : 3} />
      )}
      {kind === 'cfg' ? <rect className="dk-fl-cfgbar" x={x} y={y} width={5} height={h} /> : null}
      {b.lines.map((l, i) => (
        <text key={i} className={`dk-fl-t dk-fl-t-${kind}`} x={tx} y={ty + i * LINE} textAnchor="middle">
          {l}
        </text>
      ))}
    </g>
  );
}

export function FlowDiagram({ flow }: { flow: Flow }) {
  const { t } = useI18n();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const r0 = Math.min(...flow.nodes.map((n) => n.r));
  const boxes = new Map(flow.nodes.map((n) => [n.id, boxOf({ ...n, r: n.r - r0 }, tr(t, n.text))]));
  const cols = Math.max(...flow.nodes.map((n) => n.c + (n.w ?? 1)));
  const rows = Math.max(...flow.nodes.map((n) => n.r - r0)) + 1;
  const W = PAD * 2 + cols * CW - (CW - BW) + 130;
  const H = TOP + PAD + rows * RH;
  const title = tr(t, flow.title);
  const edges = flow.edges.flatMap((e, i) => {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    if (!a || !b) return [];
    const p = route(a, b, e);
    const label = e.label ? wrap(tr(t, e.label), 26, 2) : [];
    return [{ key: `${e.from}-${e.to}-${i}`, p, dashed: e.dashed, label, at: label.length ? labelAt(p) : null }];
  });
  return (
    <div className="dk-fl-scroll">
      <svg className="dk-fl" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={title} data-flow={flow.id}>
        <defs>
          <marker id={`ah${uid}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="dk-fl-head" />
          </marker>
        </defs>
        {edges.map((e) => (
          <polyline key={e.key} className={`dk-fl-e${e.dashed ? ' dk-fl-e-dash' : ''}`} points={e.p.map((q) => q.join(',')).join(' ')} markerEnd={`url(#ah${uid})`} />
        ))}
        {[...boxes.values()].map((b) => (
          <Shape key={b.id} b={b} />
        ))}
        {edges.map((e) =>
          e.at
            ? e.label.map((l, i) => (
                <text key={`${e.key}-l${i}`} className="dk-fl-el" x={e.at!.x} y={e.at!.y + (i - (e.label.length - 1)) * 12} textAnchor={e.at!.anchor}>
                  {l}
                </text>
              ))
            : null,
        )}
      </svg>
    </div>
  );
}

/** The settings a flow read, and where each is set. */
export function FlowSettings({ flow }: { flow: Flow }) {
  const { t } = useI18n();
  if (!flow.settings.length) return null;
  return (
    <table className="pd-table dk-fl-set">
      <thead>
        <tr>
          <th>{t('d.flows.col.setting')}</th>
          <th>{t('d.flows.col.value')}</th>
          <th>{t('d.flows.col.where')}</th>
        </tr>
      </thead>
      <tbody>
        {flow.settings.map((s, i) => (
          <tr key={i}>
            <td>{tr(t, s.label)}</td>
            <td>{tr(t, s.value)}</td>
            <td>{t(`d.flows.where.${s.where}`)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The kinds of box, for the page's key. */
export const FLOW_KINDS = ['start', 'step', 'cfg', 'dec', 'desk', 'emp', 'ok', 'wait', 'end'] as const;

export function FlowLegend() {
  const { t } = useI18n();
  return (
    <ul className="dk-fl-legend">
      {FLOW_KINDS.map((k) => (
        <li key={k}>
          <svg width={30} height={18} aria-hidden="true">
            {k === 'dec' ? <polygon className={`dk-fl-n dk-fl-n-${k}`} points="5,1 25,1 29,9 25,17 5,17 1,9" /> : <rect className={`dk-fl-n dk-fl-n-${k}`} x={1} y={1} width={28} height={16} rx={k === 'start' ? 8 : 3} />}
            {k === 'cfg' ? <rect className="dk-fl-cfgbar" x={1} y={1} width={4} height={16} /> : null}
          </svg>
          {t(`d.flows.kind.${k}`)}
        </li>
      ))}
    </ul>
  );
}
