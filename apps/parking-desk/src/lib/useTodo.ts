/** Dashboard: loads what the signed-in role acts on and turns it into the to-do rows (lib/todo.ts). */
import { useMemo } from 'react';
import type { FleetCalendar, Inbox, TravelInbox } from '@pareto/parking/contract';
import { useRouteIf } from './data.js';
import { useAccess } from './roles.js';
import { useModules } from './modules.js';
import { todoRows, todoSources, type TodoRow } from './todo.js';

export interface TodoData {
  ready: boolean;
  rows: TodoRow[];
  sources: ReturnType<typeof todoSources>;
  inbox: Inbox | null;
  fleet: FleetCalendar | null;
  travel: TravelInbox | null;
}

export function useTodo(siteOf?: (employeeId: string) => string | null): TodoData {
  const access = useAccess();
  // R5 (N-09): a switched-off module leaves the dashboard (its tab, its rows, the menu badge).
  const modules = useModules();
  const all = todoSources(access);
  const sources = { ...all, fleet: all.fleet && modules.fleet, travel: all.travel && (modules.travelExpense || modules.fleet) };
  const seesFleet = !!access?.see.includes('fleet') && modules.fleet;
  const seesTravel = !!access?.see.includes('travel') && (modules.travelExpense || modules.fleet);
  const inbox = useRouteIf(sources.parking, 'GET /api/desk/inbox', {});
  const changes = useRouteIf(sources.parking, 'GET /api/desk/address-changes', { query: { status: 'pending' } });
  const checks = useRouteIf(sources.parking, 'GET /api/desk/address-checks', {});
  const fleet = useRouteIf(sources.fleet || seesFleet, 'GET /api/fleet/calendar', {});
  const travel = useRouteIf(sources.travel || (sources.fleet && seesTravel), 'GET /api/travel/inbox', {});
  const ok = <T,>(r: { state: string; data?: T }) => (r.state === 'ok' ? (r.data as T) : null);
  const i = ok<Inbox>(inbox as { state: string; data?: Inbox });
  const a = ok<NonNullable<Parameters<typeof todoRows>[0]['addressChanges']>>(changes as { state: string; data?: never });
  const f = ok<FleetCalendar>(fleet as { state: string; data?: FleetCalendar });
  const tr = ok<TravelInbox>(travel as { state: string; data?: TravelInbox });
  const k = ok<NonNullable<Parameters<typeof todoRows>[0]['addressChecks']>>(checks as { state: string; data?: never });
  const ready = !!access && [inbox, changes, checks, fleet, travel].every((r) => r.state !== 'loading');
  const rows = useMemo(
    () => todoRows({ inbox: i, addressChanges: a, addressChecks: k, fleet: sources.fleet ? f : null, travel: sources.travel ? tr : null, damage: tr?.damage ?? null, ...(siteOf ? { siteOf } : {}) }),
    [i, a, k, f, tr, sources.fleet, sources.travel, siteOf],
  );
  return { ready, rows, sources, inbox: i, fleet: f, travel: tr };
}
