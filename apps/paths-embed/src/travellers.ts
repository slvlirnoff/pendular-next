/**
 * Who travels: one entry per person, as a family or a group books (a parent with a partner and
 * children, a hotel guest with friends). The widget prices the group and hands the list to the
 * shop, where names and birth dates are entered; it never asks for either.
 *
 * Attribute form: comma-separated `kind[:card]`, e.g. `adult:half,adult:ga,child:junior,child,infant`.
 */
import type { Price } from './types.js';

export type TravellerKind = 'adult' | 'child' | 'infant';
/** none; half: half-fare travelcard; ga: GA travelcard; junior: Junior or Grandchild card (a child travelling with a parent or grandparent). */
export type Card = 'none' | 'half' | 'ga' | 'junior';
export interface Traveller {
  kind: TravellerKind;
  card: Card;
}

export const MAX_TRAVELLERS = 9;
export const KINDS: TravellerKind[] = ['adult', 'child', 'infant'];
/** The cards a kind of traveller can hold. */
export const CARDS: Record<TravellerKind, Card[]> = { adult: ['none', 'half', 'ga'], child: ['none', 'half', 'junior', 'ga'], infant: ['none'] };

export function parseTravellers(text: string): Traveller[] {
  const out: Traveller[] = [];
  for (const part of text.split(',')) {
    const [k, c] = part.trim().toLowerCase().split(':') as [string, string | undefined];
    if (!KINDS.includes(k as TravellerKind)) continue;
    const kind = k as TravellerKind;
    const card = CARDS[kind].includes(c as Card) ? (c as Card) : 'none';
    out.push({ kind, card });
    if (out.length === MAX_TRAVELLERS) break;
  }
  return out.length ? out : [{ kind: 'adult', card: 'none' }];
}

export const encodeTravellers = (list: Traveller[]) => list.map((t) => (t.card === 'none' ? t.kind : `${t.kind}:${t.card}`)).join(',');

/**
 * The fare a traveller pays, from a trip's full and half-fare prices (second class): children
 * from 6 to 15 pay the half fare, with a Junior or Grandchild card nothing; under 6 and GA holders
 * nothing. Null when the price it needs is unknown.
 */
export function fareOf(t: Traveller, full: Price | undefined, half: Price | undefined): Price | null {
  if (t.kind === 'infant' || t.card === 'ga' || t.card === 'junior') return { chf: 0 };
  const p = t.kind === 'child' || t.card === 'half' ? half : full;
  return p ?? null;
}

/** Which of the two prices the group needs. */
export function needs(list: Traveller[]): { full: boolean; half: boolean } {
  let full = false;
  let half = false;
  for (const t of list) {
    if (t.kind === 'infant' || t.card === 'ga' || t.card === 'junior') continue;
    if (t.kind === 'child' || t.card === 'half') half = true;
    else full = true;
  }
  return { full, half };
}

/** The group's price; null when one traveller's fare is unknown, so no partial sum is shown. */
export function groupPrice(list: Traveller[], full: Price | undefined, half: Price | undefined): Price | null {
  let chf = 0;
  let saver = false;
  let partial = false;
  for (const t of list) {
    const p = fareOf(t, full, half);
    if (!p) return null;
    chf += p.chf;
    saver ||= !!p.saver;
    partial ||= !!p.partial;
  }
  return { chf: Math.round(chf * 100) / 100, ...(saver ? { saver } : {}), ...(partial ? { partial } : {}) };
}

/** Counts by kind, for "2 adults, 1 child". */
export function counts(list: Traveller[]): Record<TravellerKind, number> {
  const c = { adult: 0, child: 0, infant: 0 };
  for (const t of list) c[t.kind]++;
  return c;
}
