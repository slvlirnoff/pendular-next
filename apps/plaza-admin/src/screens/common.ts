/** Filters live in the URL query, so a link or a reload keeps them. */
import { setQuery } from '../router.js';
import { addDays, todayZurich } from '../format.js';

export function useFilters(query: Record<string, string>, defaults: { days?: number } = {}) {
  const to = query.to ?? todayZurich();
  const from = query.from ?? addDays(to, -((defaults.days ?? 7) - 1));
  const set = (patch: Record<string, string | undefined>) => setQuery({ ...query, from, to, page: undefined, ...patch });
  return { from, to, page: Number(query.page ?? 1) || 1, q: query, set, setPage: (p: number) => setQuery({ ...query, from, to, page: String(p) }) };
}
