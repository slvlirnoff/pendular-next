/** A4 form checks, in words before the API is asked (pure, tested in test/t15.test.ts). */
import type { PoolCategory } from '@pareto/parking';

export interface SetupProblem {
  /** i18n key, d.setup.err.* */
  key: string;
  params?: Record<string, string | number>;
  /** The pool the problem is about, to show it next to that field. */
  pool?: PoolCategory;
}

export interface CarParkDraft {
  name: string;
  totalSpaces: number;
  pools: { category: PoolCategory; spaces: number }[];
}

export function checkCarParkDraft(d: CarParkDraft): SetupProblem[] {
  const out: SetupProblem[] = [];
  if (!d.name.trim()) out.push({ key: 'd.setup.err.name' });
  if (!Number.isInteger(d.totalSpaces) || d.totalSpaces < 0) out.push({ key: 'd.setup.err.total' });
  for (const p of d.pools) if (!Number.isInteger(p.spaces) || p.spaces < 0) out.push({ key: 'd.setup.err.spaces', pool: p.category });
  const sum = d.pools.reduce((a, p) => a + (Number.isFinite(p.spaces) ? p.spaces : 0), 0);
  if (d.totalSpaces > 0 && sum > d.totalSpaces) out.push({ key: 'd.setup.err.over', params: { sum, total: d.totalSpaces, over: sum - d.totalSpaces } });
  return out;
}
