/**
 * ST10c (Cyprien 15 Dec): after the server starts, the months the heavy reports read are computed
 * in the background, one at a time, so the first desk user does not wait for them: the ledger
 * (finance, payroll), parking use's day figures and the insights' year copy of the current year.
 * Values the store kept (parking.kept) are only read back. Each month is its own read, with what it
 * loaded dropped after it (the cache budget holds); a request that comes meanwhile goes first.
 * PARKING_WARM=0 turns it off.
 */
import { staleKey, type Service, type Who } from './service.js';
import { reportRoutes, useParts, yearParts } from './routes/reports.js';
import { climateRoutes } from './routes/climate.js';
import { REPORT_DEPS, routeMemoArg } from './app.js';
import type { RouteKey } from '@pareto/parking/contract';
import { addDays, lastOfMonth } from './util.js';

const pause = () => new Promise<void>((r) => setImmediate(r));

export async function warmUp(svc: Service, log: (s: string) => void = console.log): Promise<void> {
  const t = Date.now();
  const db = svc.db;
  const today = svc.today();
  const y = today.slice(0, 4);
  const yesterday = addDays(today, -1);
  const months = Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
  for (const m of months) {
    if (svc.db !== db) return; // a reset: the new state starts cold
    await svc.withData(() => svc.ledger(m, true));
    await pause();
    // Parking use reads each month up to yesterday (the same windows as the report: kept under the same key).
    const a = `${m}-01`;
    const b = lastOfMonth(m) < yesterday ? lastOfMonth(m) : yesterday;
    if (a <= b) await svc.withData(() => useParts(svc, a, b));
    await pause();
  }
  if (svc.db !== db) return;
  await svc.withData(() => yearParts(svc, y));
  svc.dropLoaded();
  // The screens' first answers (Service.stale, shared by the desk users): modal split and climate for all
  // sites, insights per site, as the screens ask for them.
  const desk = svc.db.meta.deskUsers.find((u) => u.role === 'mobilityManager') ?? svc.db.meta.deskUsers[0];
  let screens = 0;
  if (desk) {
    const who: Who = { kind: 'desk', user: desk };
    const asks: [RouteKey, string, Record<string, string>, Record<string, string>][] = [
      ['GET /api/modal-split', '/api/modal-split', {}, { siteId: 'all', department: 'all' }],
      ['GET /api/reports/climate', '/api/reports/climate', {}, { year: y, siteId: 'all', department: 'all' }],
      ...svc.db.meta.sites.map((s): [RouteKey, string, Record<string, string>, Record<string, string>] => ['GET /api/insights/:siteId', `/api/insights/${encodeURIComponent(s.id)}`, { siteId: s.id }, {}]),
    ];
    const handlers = { ...reportRoutes, ...climateRoutes } as Record<string, (c: unknown) => unknown>;
    for (const [route, path, params, q] of asks) {
      if (svc.db !== db) return;
      const fn = handlers[route];
      if (!fn) continue;
      const query = new URLSearchParams(q);
      const call = () => fn({ svc, who, params, query, body: undefined, save: async () => {} });
      await svc.stale(staleKey(route, path, query), REPORT_DEPS, false, () => svc.withData(call), () => svc.withData(call));
      screens++;
      await pause();
    }
    // Finance (exact figures: kept only until something changes), this month as the screen asks it.
    if (svc.db !== db) return;
    const fin = reportRoutes['GET /api/finance'] as (c: unknown) => unknown;
    const query = new URLSearchParams({ month: svc.today().slice(0, 7) });
    const call = () => fin({ svc, who, params: {}, query, body: undefined, save: async () => {} });
    try {
      // As the route runner does: the memo is set once the read has what it needs (loading moves no version, a Miss sets nothing).
      await svc.withData(() => svc.memo('route:GET /api/finance', REPORT_DEPS, routeMemoArg('desk', '/api/finance', query), () => Promise.resolve(call())));
      screens++;
    } catch (err) {
      svc.forget('route:GET /api/finance');
      throw err;
    }
  }
  // What every request reads first (the settings lock, the audit's alert rules): the round slices.
  if (svc.db !== db) return;
  await svc.withData(() => (svc.roundsForLock(), svc.roundsNotDaily()));
  log(`warm-up: ${months.length} months of ${y} (ledger, parking use, insights), ${screens} screens, in ${Math.round((Date.now() - t) / 1000)} s`);
}
