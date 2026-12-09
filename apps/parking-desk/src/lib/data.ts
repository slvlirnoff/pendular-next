/** Desk-wide lookups the screens share: names, the signed-in desk user, pools; and running an action. */
import { useCallback, useMemo, useState } from 'react';
import type { Api, CallArgs, RouteKey } from '@pareto/parking/contract';
import type { CompanySetup } from '@pareto/parking/contract';
import { useApi, useI18n, useRoute } from '@pareto/parking-ui';
import type { EnumOptions } from '../components/RulesBuilder.js';

/** Employee id to "First Last", for lists that only carry ids (round placements, crews). */
export function useNames(): Record<string, string> {
  return useStaff().names;
}

/** Names and the departments of the staff list, from one load. */
export function useStaff(): { names: Record<string, string>; departments: string[] } {
  const res = useRoute('GET /api/employees', { query: { pageSize: 100000 } });
  return useMemo(() => {
    if (res.state !== 'ok') return { names: {}, departments: [] };
    return { names: Object.fromEntries(res.data.rows.map((r) => [r.id, r.name])), departments: [...new Set(res.data.rows.map((r) => r.department))].sort() };
  }, [res]);
}

/** Choices for the rules on sites, departments and grades. */
export function useRuleEnums(company: CompanySetup | null, departments: string[]): EnumOptions {
  return useMemo(
    () => ({
      siteId: (company?.sites ?? []).map((s) => ({ value: s.id, label: s.name })),
      department: departments.map((d) => ({ value: d, label: d })),
      grade: Array.from({ length: 12 }, (_, i) => ({ value: `G${i + 1}`, label: `G${i + 1}` })),
    }),
    [company, departments],
  );
}

/** HR and finance read only (spec guess): their buttons are off. */
export function useReadOnly(): boolean {
  const me = useRoute('GET /api/me', {});
  return me.state === 'ok' ? (me.data.kind === 'desk' ? me.data.user.readOnly : true) : true;
}

/** Why an action is off for a read-only desk user (HR, finance), for its tooltip; undefined otherwise (R5). */
export function useRoWhy(): string | undefined {
  const readOnly = useReadOnly();
  const { t } = useI18n();
  return readOnly ? t('d.ro.inline') : undefined;
}

export function useCompany(): CompanySetup | null {
  const res = useRoute('GET /api/company', {});
  return res.state === 'ok' ? res.data : null;
}

/** "Lausanne HQ garage, yearly (240)". */
export function poolNamer(company: CompanySetup | null, cat: (c: string) => string): (id: string) => string {
  return (id) => {
    const p = company?.pools.find((x) => x.id === id);
    if (!p) return id;
    const cp = company?.carParks.find((c) => c.id === p.carParkId);
    return `${cat(p.category)} ${cp ? `(${cp.name}, ${p.spaces})` : `(${p.spaces})`}`;
  };
}

/**
 * Calls one route for a button: busy while it runs, the error in words if it fails, and the
 * loaded views refresh after it worked.
 */
export function useAction() {
  const { client, refresh } = useApi();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <K extends RouteKey>(key: K, args: CallArgs<K>, opts: { refresh?: boolean } = {}): Promise<Api[K]['res'] | null> => {
      setBusy(true);
      setError(null);
      try {
        const res = await client.call(key, args);
        if (opts.refresh !== false) refresh();
        return res;
      } catch (e) {
        setError(t('c.error', { message: (e as Error).message }));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client, refresh, t],
  );
  return { run, busy, error, setError };
}
