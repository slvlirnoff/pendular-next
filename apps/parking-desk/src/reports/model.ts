/**
 * Display helpers for the desk reports (A7 to A10): no domain rules, only how the numbers the
 * contract returns are grouped, shaded and labelled on screen. Pure, so they are tested in
 * apps/parking-desk/test/reports.test.ts.
 */
import { fmtDecimal, spanOf } from '@pareto/parking';
import { addDays, toMin } from '@pareto/parking/dates';
import type { OccupancyCell } from '@pareto/parking';
import type { SplitPart } from '@pareto/parking/contract';
import type { HectaresFile } from '@pareto/parking/fixtures';

// ---------------------------------------------------------------------------------------------
// Colours. Checked with the dataviz validator (9 Dec 2026): the mode set passes lightness, chroma,
// colour-blind and normal-vision separation on white; carpool is under 3:1 contrast, so every
// mode is also named in text next to its colour.
// ---------------------------------------------------------------------------------------------

/** The commute modes every split is folded into, in a fixed order (colour follows the mode). */
export const MODES = ['car', 'carpool', 'pt', 'bike', 'other', 'none'] as const;
export type ModeKey = (typeof MODES)[number];

export const MODE_COLOR: Record<ModeKey, string> = {
  car: '#a84c2b',
  carpool: '#d98a3d',
  pt: '#1d4ed8',
  bike: '#00897b',
  other: '#8a63c9',
  // Not a mode: no benefit held, telework. A neutral, never a series hue.
  none: '#cbd5e1',
};

/** Home segments on the A9 map. Validated as a set of three over all pairs (map cells sit side by side). */
export const SEGMENT_COLOR = { goodPt: '#1d4ed8', cycling: '#00897b', noAlternative: '#d98a3d' } as const;

/** One hue, light to dark, for magnitude (occupancy, PT minutes): the system's blue. */
export const BLUE_RAMP = ['#eaf0fd', '#c7d7fb', '#93b2f2', '#5b86e5', '#1d4ed8', '#1740b0'] as const;

/**
 * The labels the contract uses in the three splits ("Parking space", "Car", "carAlone"…) as one
 * mode, so the three bars read against each other. Unknown labels fall into "other".
 */
export function modeOf(label: string): ModeKey {
  const k = label.toLowerCase().replace(/[^a-z]/g, '');
  if (['parkingspace', 'parkingpermit', 'permit', 'car', 'caralone', 'motorbike'].includes(k)) return 'car';
  if (['carpoolspace', 'carpoolpermit', 'carpool'].includes(k)) return 'carpool';
  // Park and Rail counts with PT: most of the trip is by train.
  if (['ptsubsidy', 'pt', 'parkrail', 'train', 'bus', 'publictransport'].includes(k)) return 'pt';
  if (['bikesubsidy', 'bike', 'ebike', 'bikeorebike', 'walk'].includes(k)) return 'bike';
  // G2: `unknown` (observed split): no benefit held that day, or a released space.
  if (['none', 'telework', 'off', 'unknown'].includes(k)) return 'none';
  return 'other';
}

export interface FoldedPart {
  mode: ModeKey;
  count: number;
  pct: number;
  /** The contract's labels folded into this part. */
  labels: string[];
}

/** Folds a split into the fixed mode order; shares re-summed from the counts. */
export function foldSplit(parts: SplitPart[]): FoldedPart[] {
  const total = parts.reduce((a, p) => a + p.count, 0);
  const by = new Map<ModeKey, FoldedPart>();
  for (const p of parts) {
    const mode = modeOf(p.label);
    const f = by.get(mode) ?? { mode, count: 0, pct: 0, labels: [] };
    f.count += p.count;
    f.labels.push(p.label);
    by.set(mode, f);
  }
  return MODES.filter((m) => by.has(m)).map((m) => {
    const f = by.get(m)!;
    return { ...f, pct: total ? Math.round((f.count / total) * 1000) / 10 : 0 };
  });
}

// ---------------------------------------------------------------------------------------------
// Occupancy
// ---------------------------------------------------------------------------------------------

/**
 * Option A (Cyprien 10 Dec): each pool at its own size, split by how its spaces were used. Order
 * = left to right in a cell's bar. Released spaces stay in their holder's pool.
 */
export const USE_PARTS = ['held', 'releasedRebooked', 'releasedEmpty', 'booked', 'vehicles', 'free'] as const;
export type UsePart = (typeof USE_PARTS)[number];

/** Blue family for spaces in use, amber for released spaces left empty (the one to notice). */
export const USE_COLOR: Record<UsePart, string> = {
  held: '#1d4ed8',
  releasedRebooked: 'repeating-linear-gradient(135deg, #93b4ff 0 3px, #1d4ed8 3px 5px)',
  releasedEmpty: '#f5b544',
  booked: '#60a5fa',
  vehicles: '#475569',
  free: 'transparent',
};

/** A cell's use; from the older fields when the API sends none (closed spaces left out). */
export function useOf(c: OccupancyCell): NonNullable<OccupancyCell['use']> {
  if (c.use) return c.use;
  const size = c.capacity;
  return { size, held: c.granted, releasedRebooked: 0, releasedEmpty: 0, booked: c.booked, lent: 0, vehicles: 0, free: Math.max(0, size - c.granted - c.booked) };
}

/** QW9 (run 4 MOB-11): a day's released spaces: all of them, the ones a colleague took, the ones left empty. */
export function releasedOf(u: NonNullable<OccupancyCell['use']>): { released: number; rebooked: number; notRebooked: number } {
  return { released: u.releasedRebooked + u.releasedEmpty, rebooked: u.releasedRebooked, notRebooked: u.releasedEmpty };
}

/** Spaces in use: held, rebooked after a release, booked, vehicles. */
export function inUse(u: NonNullable<OccupancyCell['use']>): number {
  return u.held + u.releasedRebooked + u.booked + u.vehicles;
}

/**
 * A day's cars by right to park (option B's view, as the grid's total row): permit holders
 * (carpool crews included), day bookings (own pool, spare spaces or a colleague's released one),
 * visitors, pool vehicles.
 */
export function byRight(cells: OccupancyCell[], visitorPools: Set<string>): { permits: number; daily: number; visitors: number; vehicles: number } {
  const r = { permits: 0, daily: 0, visitors: 0, vehicles: 0 };
  for (const c of cells) {
    const u = useOf(c);
    r.permits += u.held;
    r.vehicles += u.vehicles;
    r.daily += u.releasedRebooked;
    if (visitorPools.has(c.poolId)) r.visitors += u.booked;
    else r.daily += u.booked;
  }
  return r;
}

export type OccupancyMeasure = 'used' | 'released' | 'free';

/** Used = held by a permit (not released) or booked; the A7 grid's three views. */
export function measure(c: Pick<OccupancyCell, 'granted' | 'booked' | 'released' | 'free'>, m: OccupancyMeasure): number {
  return m === 'used' ? c.granted + c.booked : m === 'released' ? c.released : c.free;
}

/** Step of BLUE_RAMP for a share used (0 to 1): white below 60%, darkest from 97%. */
export function shadeStep(share: number): number {
  if (share >= 0.97) return 5;
  if (share >= 0.85) return 4;
  if (share >= 0.7) return 2;
  if (share >= 0.6) return 1;
  return -1;
}

export interface OccupancySummary {
  /** Average share used on weekdays, all pools of the car park counted together, %. */
  avgPct: number;
  /** The fullest day and its share, %. */
  peak: { date: string; pct: number } | null;
  released: number;
  /** Released spaces nobody used (space-days). */
  releasedEmpty: number;
  /** Days on which the car park (all pools) was at 97% or more. */
  fullDays: number;
}

/**
 * The cells to show for a part of the day. A full day is the busier of the morning and the
 * afternoon (most used) when the API only gives half days for a pool and date; a half day is the
 * full day when the API gives no halves.
 */
export function cellsForPart(cells: OccupancyCell[], part: OccupancyCell['part']): OccupancyCell[] {
  if (part !== 'full') return cells.some((c) => c.part === part) ? cells.filter((c) => c.part === part) : cells.filter((c) => c.part === 'full');
  const full = new Map<string, OccupancyCell>();
  const half = new Map<string, OccupancyCell>();
  const used = (c: OccupancyCell) => c.granted + c.booked;
  for (const c of cells) {
    const k = `${c.poolId}|${c.date}`;
    if (c.part === 'full') full.set(k, c);
    else {
      const prev = half.get(k);
      if (!prev || used(c) > used(prev)) half.set(k, c);
    }
  }
  for (const [k, c] of half) if (!full.has(k)) full.set(k, { ...c, part: 'full' });
  return [...full.values()];
}

/**
 * The cells to show for a slot (T6): per pool and date, the slot's fullest time segment (fewest
 * free), so "Morning: 3 free" means 3 spaces free the whole morning. Segments are the API's cell
 * parts ("07:00-13:00"); `null` = the day (the car park's busiest segment).
 */
export function cellsForSlot(cells: OccupancyCell[], slot: { from: string; to: string } | null): OccupancyCell[] {
  if (!slot) return cellsForPart(cells, 'full');
  const [a, b] = spanOf(slot);
  const inSlot = (part: string) => {
    const m = /^(\d\d:\d\d)-(\d\d:\d\d)$/.exec(part);
    if (!m) return false;
    const x = toMin(m[1]!);
    const y = toMin(m[2]!);
    // A segment of the day overlaps the slot's piece on its own date (a night slot's tail is the next date's).
    return x < Math.min(b, 1440) && a < y;
  };
  const best = new Map<string, OccupancyCell>();
  for (const c of cells) {
    if (!inSlot(c.part)) continue;
    const k = `${c.poolId}|${c.date}`;
    const prev = best.get(k);
    if (!prev || c.free < prev.free) best.set(k, c);
  }
  return best.size ? [...best.values()] : cellsForPart(cells, 'full');
}

export function summarize(cells: OccupancyCell[], parts: OccupancyCell['part'][] = ['full']): OccupancySummary {
  const byDay = new Map<string, { used: number; cap: number; released: number; empty: number }>();
  for (const c of cells) {
    if (!parts.includes(c.part)) continue;
    const d = byDay.get(c.date) ?? { used: 0, cap: 0, released: 0, empty: 0 };
    d.used += c.granted + c.booked;
    d.cap += c.capacity;
    d.released += c.released;
    d.empty += c.use?.releasedEmpty ?? 0;
    byDay.set(c.date, d);
  }
  const days = [...byDay.entries()].filter(([, d]) => d.cap > 0);
  if (days.length === 0) return { avgPct: 0, peak: null, released: 0, releasedEmpty: 0, fullDays: 0 };
  const share = (d: { used: number; cap: number }) => d.used / d.cap;
  const peak = days.reduce((a, b) => (share(b[1]) > share(a[1]) ? b : a));
  return {
    avgPct: Math.round((days.reduce((a, [, d]) => a + share(d), 0) / days.length) * 100),
    peak: { date: peak[0], pct: Math.round(share(peak[1]) * 100) },
    released: days.reduce((a, [, d]) => a + d.released, 0),
    releasedEmpty: days.reduce((a, [, d]) => a + d.empty, 0),
    fullDays: days.filter(([, d]) => share(d) >= 0.97).length,
  };
}

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

/** Monday of the week of an ISO date. */
export function mondayOf(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export { addDays };

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

// ---------------------------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------------------------

/** Saves a text answer (the CSV exports) as a file in the browser. */
/** Saves bytes (XLSX, PDF) as a file. */
export function downloadBytes(name: string, bytes: Uint8Array, type: string): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  // A BOM so Excel reads the accents of the CSV right.
  const blob = new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rounds a number for a short label: 7,912,400 → "7.9 M", 12,400 → "12.4 k". */
export function short(n: number, locale = 'en-CH'): string {
  void locale;
  const f = (v: number, d: number) => fmtDecimal(v, d);
  const a = Math.abs(n);
  if (a >= 1e6) return `${f(n / 1e6, 1)} M`;
  if (a >= 1e4) return `${f(n / 1e3, 1)} k`;
  return f(n, 0);
}

// ---------------------------------------------------------------------------------------------
// A9 Prism layers
// ---------------------------------------------------------------------------------------------

export type PrismLayer = 'none' | 'pt' | 'ratio' | 'parkRail' | 'ebike';

/** Class bounds per layer: class i+1 for values up to BOUNDS[i]; past the last, the last class. */
export const LAYER_BOUNDS: Record<Exclude<PrismLayer, 'none'>, number[]> = {
  pt: [20, 30, 45, 60, Infinity],
  ebike: [15, 20, 30, 45, Infinity],
  parkRail: [20, 30, 45, 60, Infinity],
  ratio: [1.3, 1.6, 2, 3, Infinity],
};

/** Hectare classes for a layer: 0 = no value (not drawn), 1 to 5 = light to dark. */
export function hectareClasses(h: HectaresFile, layer: Exclude<PrismLayer, 'none'>): Uint8Array {
  const out = new Uint8Array(h.e.length);
  const bounds = LAYER_BOUNDS[layer];
  for (let i = 0; i < h.e.length; i++) {
    const v = layer === 'ratio' ? (h.pt[i]! > 0 && h.car[i]! > 0 ? h.pt[i]! / h.car[i]! : -1) : h[layer][i]!;
    if (v < 0) continue;
    const k = bounds.findIndex((b) => v <= b);
    out[i] = (k < 0 ? bounds.length - 1 : k) + 1;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// A8 what-if
// ---------------------------------------------------------------------------------------------

/**
 * The API takes fewer or more spaces as a % of the permits held today; the desk thinks in spaces
 * ("20 fewer"). `base` is the permits held today. Exact enough that the API's rounding gives back
 * `spaces`.
 */
export function spacesToPct(spaces: number, base: number): number {
  if (!base) return 0;
  return (spaces / base) * 100;
}

export interface WhatIfLine {
  key: 'permits' | 'fees' | 'subsidies' | 'net' | 'co2';
  /** Signed, in the direction the label says: permits held, money in (fees), money out (subsidies), net for the company, tonnes. */
  value: number;
  /** good for the budget or the climate, bad, or neither. */
  tone: 'good' | 'bad' | 'none';
}

/**
 * The what-if answer as lines a person reads one way: fees are money in, subsidies money paid
 * out (the API's costChangeChf is negative when the company pays more), net is what the company
 * gains (+) or loses (−) a year.
 */
export function whatIfLines(r: { permitsLost: number; permitsGained: number; revenueChangeChf: number; costChangeChf: number; co2ChangeT: number }): WhatIfLine[] {
  const permits = r.permitsGained - r.permitsLost;
  const paidOut = -r.costChangeChf;
  const net = r.revenueChangeChf + r.costChangeChf;
  const tone = (v: number, upIsGood: boolean): WhatIfLine['tone'] => (v === 0 ? 'none' : v > 0 === upIsGood ? 'good' : 'bad');
  return [
    { key: 'permits', value: permits, tone: 'none' },
    { key: 'fees', value: r.revenueChangeChf, tone: tone(r.revenueChangeChf, true) },
    { key: 'subsidies', value: paidOut, tone: tone(paidOut, false) },
    { key: 'net', value: net, tone: tone(net, true) },
    { key: 'co2', value: r.co2ChangeT, tone: tone(r.co2ChangeT, false) },
  ];
}

/** Who a what-if touches, one entry per person: "loses the permit, takes the PT subsidy". */
export function whatIfPeople(people: { employeeId: string; change: 'losesPermit' | 'gainsPermit' | 'takesSubsidy' }[]): { employeeId: string; changes: string[] }[] {
  const by = new Map<string, string[]>();
  for (const p of people) {
    const xs = by.get(p.employeeId) ?? [];
    if (!xs.includes(p.change)) xs.push(p.change);
    by.set(p.employeeId, xs);
  }
  return [...by.entries()].map(([employeeId, changes]) => ({ employeeId, changes }));
}
