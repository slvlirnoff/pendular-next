/**
 * The seeded lottery that breaks ties last. Each person gets a number from the round's seed, the
 * tier and their id, so the draw does not depend on the order requests arrive in, and the same
 * seed always gives the same order (the round logs each draw).
 */

/** FNV-1a over a string, 32 bits. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A number in [0, 1) for one person in one tier of a round. */
export function lotteryNumber(seed: number, tierId: string, employeeId: string): number {
  // mulberry32 step over the mixed hash, so close ids spread out.
  let t = (hash32(`${seed}|${tierId}|${employeeId}`) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
