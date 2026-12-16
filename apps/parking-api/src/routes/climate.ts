/** G1-G5: the climate report (A10): cat. 6 + 7 view and its workbook. Rules in `@pareto/parking/contract` (climate.ts), shared with mock mode. */
import { climateOf, climateYear, FleetDeskError, financeByCostCentre, travelFootprints, withoutPeople } from '@pareto/parking/contract';
import { modulesOf } from '@pareto/parking';
import { climateWorkbook, type CostCentreYear } from '@pareto/parking/report';
import type { Service } from '../service.js';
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
    const year = run(() => climateYear({ year: query.get('year') }, svc.today()));
    return run(() => climateOf(insightsInput(svc, year), reportStore(svc), { year, siteId: query.get('siteId'), department: query.get('department') }));
  },
  'GET /api/exports/climate.xlsx': ({ svc, who, query }) => {
    svc.deskRead(who);
    const store = reportStore(svc);
    const siteId = query.get('siteId') || undefined;
    const year = run(() => climateYear({ year: query.get('year') }, svc.today()));
    const v = run(() => climateOf(insightsInput(svc, year), store, { year, siteId: siteId ?? null }));
    const foot = travelFootprints(store, year, siteId ? { siteId } : {});
    // Q4: the viewer role reads the report without people: no employee id on the trip lines.
    const viewer = who.kind === 'desk' && who.user.role === 'viewer';
    return climateWorkbook(reportData(svc, year, siteId, false), v, viewer ? withoutPeople(foot) : foot, { generatedAt: svc.now });
  },
  'GET /api/exports/report.pdf': async ({ svc, who, query }) => {
    svc.deskRead(who);
    const siteId = query.get('siteId') || undefined;
    const year = run(() => climateYear({ year: query.get('year') }, svc.today()));
    const climate = run(() => climateOf(insightsInput(svc, year), reportStore(svc), { year, siteId: siteId ?? null }));
    // Node only (pdfkit, fonts on disk): imported here so the app graph stays free of Node APIs.
    const { renderReportPdf } = await import('@pareto/parking/report/pdf');
    // H3: Prism's recorded field of each site in scope draws its access pages.
    const files = await Promise.all(svc.db.meta.sites.filter((x) => !siteId || x.id === siteId).map((x) => svc.fx.prism?.(x.id) ?? null));
    const prism = files.flatMap((f) => (f ? [{ siteId: f.siteId, generatedAt: f.generatedAt, field: f.field }] : []));
    return (await renderReportPdf(reportData(svc, year, siteId, true, { climate, prism }))).bytes;
  },
  'GET /api/exports/parking-costs.pdf': async ({ svc, who, query }) => {
    svc.deskRead(who);
    const siteId = query.get('siteId') || undefined;
    const year = run(() => climateYear({ year: query.get('year') }, svc.today()));
    const { renderParkingCostsPdf } = await import('@pareto/parking/report/pdf');
    return (await renderParkingCostsPdf(reportData(svc, year, siteId, true, { costCentres: costCentresOf(svc, year, siteId) }))).bytes;
  },
};

/** G7: the year's charges per cost centre (parking ledger, pool vehicles, claims), as Finance shows them. */
export function costCentresOf(svc: Service, year: number, siteId?: string): CostCentreYear[] {
  const last = `${year}-12` < svc.today().slice(0, 7) ? `${year}-12` : svc.today().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= last);
  const onSite = (id?: string | null) => !siteId || (id ? svc.db.get('employees', id)?.siteId === siteId : false);
  const ledger = new Map(months.map((m) => [m, svc.ledger(m).filter((l) => onSite(l.employeeId))]));
  const { byCostCentre } = financeByCostCentre(ledger, last, modulesOf(svc.config).fleet ? reportStore(svc) : null, siteId);
  return byCostCentre.map((x) => ({ costCentre: x.costCentre, parkingChf: x.yearToDate, subsidiesChf: x.subsidies?.yearToDate ?? 0, fleetChf: x.fleet?.yearToDate ?? 0, claimsChf: x.claims?.yearToDate ?? 0 }));
}
