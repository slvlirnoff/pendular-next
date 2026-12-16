/** U10: checks on a car park save that the API and mock mode share. */
import type { SpacePool } from '../types.js';

/**
 * A pool whose feature counts (covered, wide, EV …) exceed its spaces: "pool reserve: covered
 * 4 spaces, more than the pool's 2". The save is refused with this message (run 3: it did nothing visible).
 */
export function poolFeatureProblem(p: Pick<SpacePool, 'category' | 'spaces' | 'features'>): string | null {
  const over = (p.features ?? []).find((f) => Number.isFinite(p.spaces) && f.spaces > p.spaces);
  return over ? `pool ${p.category}: ${over.feature} ${over.spaces} spaces, more than the pool's ${p.spaces}` : null;
}
