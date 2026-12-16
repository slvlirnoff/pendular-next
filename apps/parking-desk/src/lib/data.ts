/** Desk-wide lookups the screens share: names, the signed-in desk user, pools; and running an action. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiCallError, type Api, type CallArgs, type RouteKey } from '@pareto/parking/contract';
import { useAskReason } from '../components/ReasonPrompt.js';
import type { CompanySetup, ContactDetails } from '@pareto/parking/contract';
import { useApi, useI18n, useRoute } from '@pareto/parking-ui';
import type { EnumOptions } from '../components/RulesBuilder.js';

/** Employee id to "First Last", for lists that only carry ids (round placements, crews). */
export function useNames(): Record<string, string> {
  return useStaff().names;
}

/** Desk user id to name ("Claire Dubois", not "desk-mobility"); empty while loading. */
export function useDeskNames(): Record<string, string> {
  const res = useRoute('GET /api/demo/users', {});
  return useMemo(() => (res.state === 'ok' ? Object.fromEntries(res.data.desk.map((u) => [u.id, u.name])) : {}), [res]);
}

/**
 * Names and the departments of the whole staff list. The API serves at most 2000 rows a page, so
 * every page is loaded: with one page, people after the 500th showed as bare ids (R4, B8-01).
 */
export interface Staff {
  names: Record<string, string>;
  departments: string[];
  /** Dashboard: work e-mail and phones, for the call and e-mail links. */
  contacts: Record<string, ContactDetails>;
  sites: Record<string, string>;
  /** False until the list is in (or never, for a role that may not read it). */
  ready?: boolean;
}

type StaffRow = { id: string; name: string; department: string; siteId: string; contact?: ContactDetails };

/** One load of the staff list per client, user and data version, shared by every screen that asks (the menu badges and the dashboard both need it). */
const staffLoads = new WeakMap<object, { key: string; rows: Promise<StaffRow[]> }>();
function loadStaff(client: ReturnType<typeof useApi>['client'], key: string): Promise<StaffRow[]> {
  const had = staffLoads.get(client);
  if (had && had.key === key) return had.rows;
  const rows = (async () => {
    const all: StaffRow[] = [];
    for (let page = 1; page < 100; page++) {
      const r = await client.call('GET /api/employees', { query: { pageSize: 2000, page } });
      all.push(...r.rows);
      if (r.rows.length === 0 || all.length >= r.total) break;
    }
    return all;
  })();
  rows.catch(() => staffLoads.delete(client));
  staffLoads.set(client, { key, rows });
  return rows;
}

export function useStaff(): Staff {
  const { client, user, version } = useApi();
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  // B5 (Y4): reception never reads the staff list (the API refuses it): no call, no 403 in the console.
  const me = useRoute('GET /api/me', {});
  const allowed = me.state === 'ok' && (me.data.kind !== 'desk' || me.data.user.role !== 'reception');
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    loadStaff(client, `${user ?? ''}|${version}`)
      .then((all) => {
        if (live) setRows(all);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, user, version, allowed]);
  return useMemo(() => {
    if (!rows) return { names: {}, departments: [], contacts: {}, sites: {} };
    return {
      names: Object.fromEntries(rows.map((r) => [r.id, r.name])),
      departments: [...new Set(rows.map((r) => r.department))].sort(),
      contacts: Object.fromEntries(rows.flatMap((r) => (r.contact ? [[r.id, r.contact]] : []))),
      sites: Object.fromEntries(rows.map((r) => [r.id, r.siteId])),
      ready: true,
    };
  }, [rows]);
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

/**
 * Parking decisions are off for this desk user: grants, rounds, offers, requests, setup. Only the
 * roles that write the inbox make them (the mobility manager). B5 (Q2): HR is not read only any more
 * (it writes staff records, `useCanWrite('employees')`), but it still does not decide parking.
 */
export function useReadOnly(): boolean {
  const me = useRoute('GET /api/me', {});
  if (me.state !== 'ok' || me.data.kind !== 'desk') return true;
  return me.data.user.readOnly || !(me.data.access?.write.includes('inbox') ?? true);
}

/** Layout round 2 (M2, option B): the settings are frozen, so settings forms show greyed until someone opens them. */
export function useSettingsFrozen(): boolean {
  const lock = useRoute('GET /api/settings/lock', {});
  return lock.state === 'ok' && lock.data.state !== 'open';
}

/** B5 (Q2): the signed-in role is HR (staff records, long leaves, asks on someone's behalf). */
export function useIsHr(): boolean {
  const me = useRoute('GET /api/me', {});
  return me.state === 'ok' && me.data.kind === 'desk' && me.data.user.role === 'hr';
}

/** Why an action is off for a read-only desk user (HR, finance), for its tooltip; undefined otherwise (R5). */
export function useRoWhy(): string | undefined {
  const readOnly = useReadOnly();
  const hr = useIsHr();
  const { t } = useI18n();
  return readOnly ? t(hr ? 'd.b5.hr.notHr' : 'd.ro.inline') : undefined;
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

/** A 400 that asks for a reason (Q11): the call can go again with one. */
export const asksReason = (e: unknown): boolean => e instanceof ApiCallError && e.status === 400 && typeof e.body !== 'string' && e.body.error === 'reasonRequired';

/**
 * Calls a route; when the API says the change needs a reason (frozen settings, Q11), asks for it
 * and calls again. Null when the reason was not given. For forms that run their own busy state.
 */
export function useCallWithReason() {
  const { client } = useApi();
  const askReason = useAskReason();
  return useCallback(
    async <K extends RouteKey>(key: K, args: CallArgs<K>): Promise<Api[K]['res'] | null> => {
      try {
        return await client.call(key, args);
      } catch (e) {
        if (!asksReason(e)) throw e;
        const reason = await askReason();
        if (!reason) return null;
        return client.call(key, { ...args, reason });
      }
    },
    [client, askReason],
  );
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
  const askReason = useAskReason();
  const run = useCallback(
    async <K extends RouteKey>(key: K, args: CallArgs<K>, opts: { refresh?: boolean } = {}): Promise<Api[K]['res'] | null> => {
      setBusy(true);
      setError(null);
      try {
        // Q11: a change the API says needs a reason, and whose form had none, asks for it and goes again.
        let res: Api[K]['res'];
        try {
          res = await client.call(key, args);
        } catch (e) {
          if (!asksReason(e)) throw e;
          const reason = await askReason();
          if (!reason) return null;
          res = await client.call(key, { ...args, reason });
        }
        if (opts.refresh !== false) refresh();
        return res;
      } catch (e) {
        setError(t('c.error', { message: (e as Error).message }));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [client, refresh, t, askReason],
  );
  return { run, busy, error, setError };
}

/** N1: a route read only when `on` (a role that may not read it gets no 403 in the console). */
export function useRouteIf<K extends RouteKey>(on: boolean, key: K, args: CallArgs<K>): { state: 'off' | 'loading' } | { state: 'ok'; data: Api[K]['res'] } | { state: 'error'; error: Error } {
  const { client, user, version } = useApi();
  const [res, setRes] = useState<{ state: 'off' | 'loading' } | { state: 'ok'; data: Api[K]['res'] } | { state: 'error'; error: Error }>({ state: on ? 'loading' : 'off' });
  const dep = JSON.stringify(args);
  useEffect(() => {
    if (!on) {
      setRes({ state: 'off' });
      return;
    }
    let live = true;
    client.call(key, args).then(
      (data) => live && setRes({ state: 'ok', data }),
      (error: Error) => live && setRes({ state: 'error', error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, client, key, dep, user, version]);
  return res;
}
