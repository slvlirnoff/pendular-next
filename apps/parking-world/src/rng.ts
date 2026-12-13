/**
 * Seeded random streams. A stream is named (`E-0001|2026-12-14|presence`), so what one person does on
 * one day never depends on the order the world asks things in: the same seed gives the same year.
 */
export interface Rng {
  /** [0, 1). */
  next(): number;
  chance(p: number): boolean;
  int(lo: number, hi: number): number;
  pick<T>(items: readonly T[]): T;
  /** A normal draw (Box-Muller). */
  normal(mean: number, sd: number): number;
}

/** FNV-1a: a string to 32 bits. */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** mulberry32 from a 32-bit seed. */
export function rngOf(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p) => next() < p,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (items) => items[Math.floor(next() * items.length)]!,
    normal: (mean, sd) => mean + sd * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()),
  };
}

/** The stream of one named thing under the world's seed. */
export const stream = (seed: number, ...key: (string | number)[]): Rng => rngOf(hash32(`${seed}|${key.join('|')}`));
