/** G1-G5: the climate report (A10): cat. 6 + 7 view and its workbook. Rules in `@pareto/parking/contract` (climate.ts), shared with mock mode. */
import { climateOf, climateYear, FleetDeskError, travelFootprints } from '@pareto/parking/contract';
import { climateWorkbook } from '@pareto/parking/report';
import { HttpError } from '../service.js';
import { reportStore } from './fleet.js';
import { insightsInput, reportData } from './reports.js';
import type { Handlers } from './router.js';

function run<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof FleetDeskError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

export const climateRoutes: Handlers = {
  'GET /api/reports/climate': ({ svc, who, query }) => {
    svc.deskRead(who);
    return run(() => climateOf(insightsInput(svc), reportStore(svc), { year: query.get('year'), siteId: query.get('siteId'), department: query.get('department') }));
  },
  'GET /api/exports/climate.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const store = reportStore(svc);
    const siteId = query.get('siteId') || undefined;
    const year = run(() => climateYear({ year: query.get('year') }, svc.today()));
    const v = run(() => climateOf(insightsInput(svc), store, { year, siteId: siteId ?? null }));
    return climateWorkbook(reportData(svc, year, siteId, false), v, travelFootprints(store, year, siteId ? { siteId } : {}), { generatedAt: svc.now });
  },
};
