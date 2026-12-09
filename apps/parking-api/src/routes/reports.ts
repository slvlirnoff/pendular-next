/** A7 occupancy and gate list, A8 finance and exports, A9 insights, A10 modal split and Scope 3. */
import type { FinanceLine, GateRow, InsightsView, WhatIfResult } from '@pareto/parking/contract';
import type { InsightsInput } from '@pareto/parking/insights';
import type { FinderId, LedgerKind, Segment } from '@pareto/parking/types';
import { activeOn, engine } from '../domain/engine.js';
import { DEFAULT_INSIGHTS_OPTIONS, FINDER_IDS, FINDER_NAMES, finderCondition, insightsView, modalSplit, runFinder, scope3, scope3Csv } from '@pareto/parking/insights';
import { type Service, badRequest, isPermitGrant, notFound, dateParam, yearParam } from '../service.js';
import { addDays, lastOfMonth, pct, round2, toCsv } from '../util.js';
import type { Handlers } from './router.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

function gate(svc: Service, carParkId: string, date: string): GateRow[] {
  const releasedGrants = new Set(svc.db.all('releases').filter((r) => r.date === date && r.carParkId === carParkId && !r.undoneAt && r.part === 'full').map((r) => r.grantId));
  const pools = new Map(svc.db.all('pools').map((p) => [p.id, p]));
  const plateOf = (emp: string, requestId?: string) => (requestId ? svc.db.get('requests', requestId)?.plate : undefined) ?? svc.employee(emp).declared.plates?.[0] ?? null;
  const rows: GateRow[] = [];
  for (const g of svc.db.all('grants')) {
    if (g.carParkId !== carParkId || !isPermitGrant(g) || !activeOn(g, date) || releasedGrants.has(g.id)) continue;
    const e = svc.employee(g.employeeId);
    const cat = g.poolId ? pools.get(g.poolId)?.category : undefined;
    rows.push({ plate: plateOf(e.id, g.requestId), employeeId: e.id, name: svc.nameOf(e), why: g.kind === 'carpoolPermit' ? 'carpool' : cat === 'reducedMobility' ? 'reducedMobility' : 'permit', ...(g.space ? { space: g.space } : {}), part: g.part ?? 'full' });
  }
  for (const b of svc.db.all('bookings')) {
    if (b.carParkId !== carParkId || b.date !== date || b.status !== 'granted') continue;
    const e = svc.employee(b.employeeId);
    rows.push({ plate: b.visitor ? null : plateOf(e.id, b.requestId), employeeId: e.id, name: svc.nameOf(e), ...(b.visitor ? { visitor: b.visitor } : {}), why: b.visitor ? 'visitor' : 'booking', ...(b.space ? { space: b.space } : {}), part: b.part });
  }
  return rows.sort((a, b) => a.why.localeCompare(b.why) || a.name.localeCompare(b.name));
}

const KINDS: LedgerKind[] = ['permitFee', 'occasionalFee', 'visitorCharge', 'releaseCredit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'rentedSpaces'];

function insightsInput(svc: Service): InsightsInput {
  return {
    settings: svc.settings,
    employees: svc.db.all('employees'),
    commutes: svc.db.all('commutes'),
    grants: svc.db.all('grants'),
    survey: svc.db.all('survey'),
    sites: svc.db.meta.sites,
    offers: svc.db.all('offers'),
    bookings: svc.db.all('bookings'),
    releases: svc.db.all('releases'),
    today: svc.today(),
  };
}

export const reportRoutes: Handlers = {
  'GET /api/occupancy': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]!.id;
    svc.db.get('carParks', carParkId) ?? notFound(`car park ${carParkId}`);
    const from = dateParam(query, 'from', svc.today());
    const to = query.get('to') ?? addDays(from, 4);
    if (!DATE.test(from) || !DATE.test(to) || to < from) badRequest('from and to are dates, from before to');
    if (addDays(from, 400) < to) badRequest('At most 400 days at a time');
    return { carParkId, from, to, cells: engine.occupancy(carParkId, from, to, svc.ctx()) };
  },
  'GET /api/occupancy/gate': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]!.id;
    const date = dateParam(query, 'date', svc.today());
    if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
    return { carParkId, date, rows: gate(svc, carParkId, date) };
  },
  'GET /api/exports/access.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    const carParkId = query.get('carParkId') ?? svc.db.all('carParks')[0]!.id;
    const date = dateParam(query, 'date', svc.today());
    if (!DATE.test(date)) badRequest('date is YYYY-MM-DD');
    return toCsv(['date', 'carParkId', 'plate', 'employeeId', 'name', 'visitor', 'why', 'space', 'part'], gate(svc, carParkId, date).map((r) => [date, carParkId, r.plate, r.employeeId, r.name, r.visitor, r.why, r.space, r.part]));
  },

  'GET /api/finance': ({ svc, who, query }) => {
    svc.deskRead(who);
    const month = query.get('month') ?? (query.get('year') ? `${query.get('year')}-12` : svc.today().slice(0, 7));
    if (!MONTH.test(month)) badRequest('month is YYYY-MM');
    const year = Number(month.slice(0, 4));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const upTo = months.filter((m) => m <= month);
    const ledger = new Map(months.map((m) => [m, svc.ledger(m)]));
    const sum = (ms: string[], f: (l: { kind: LedgerKind; chf: number; costCentre: string }) => boolean) => round2(ms.flatMap((m) => ledger.get(m)!).filter(f).reduce((a, l) => a + l.chf, 0));
    const basis = (kind: LedgerKind) => {
      const ls = ledger.get(month)!.filter((l) => l.kind === kind);
      const people = new Set(ls.map((l) => l.employeeId)).size;
      switch (kind) {
        case 'permitFee': {
          // All car parks of the company: say where they are, so 301 is not read against one pool of 240.
          const perCarPark = new Map<string, Set<string>>();
          for (const l of ls) {
            const g = l.ref ? svc.db.get('grants', l.ref) : undefined;
            const cp = g?.carParkId ? svc.db.get('carParks', g.carParkId)?.name ?? g.carParkId : '?';
            perCarPark.set(cp, (perCarPark.get(cp) ?? new Set()).add(l.employeeId ?? ''));
          }
          const parts = [...perCarPark].sort((a, b) => b[1].size - a[1].size).map(([cp, set]) => `${cp} ${set.size}`);
          return `${people} permits${parts.length > 1 ? ` (${parts.join(', ')})` : ''}`;
        }
        case 'occasionalFee': return `${ls.length} days and half days`;
        case 'visitorCharge': return `${ls.length} visits`;
        case 'releaseCredit': return `${ls.length} released days${svc.settings.releaseCreditOnlyWhenRebooked ? ', rebooked' : ''}, CHF ${svc.settings.releaseCreditChf}`;
        case 'ptSubsidy': return `${people} people, ${svc.settings.ptSubsidyPct}% of the pass, cap CHF ${svc.settings.ptSubsidyCapChf}`;
        case 'bikeSubsidy': return `${ls.length} purchases`;
        case 'mobilityBudget': return `${people} people`;
        case 'rentedSpaces': return ls.map((l) => l.basis).join(', ');
      }
    };
    const lines: FinanceLine[] = KINDS.map((kind) => ({ kind, basis: basis(kind) ?? '', month: sum([month], (l) => l.kind === kind), yearToDate: sum(upTo, (l) => l.kind === kind) }));
    const ccs = [...new Set(months.flatMap((m) => ledger.get(m)!.map((l) => l.costCentre)))].sort();
    const holdersAt = (d: string) => {
      const g = svc.db.all('grants').filter((x) => activeOn(x, d));
      const offerType = (id: string) => svc.db.get('offers', id)?.type;
      return {
        'Yearly permit (car)': g.filter((x) => x.kind === 'permit' && offerType(x.offerId) === 'yearlyPermit').length,
        'Monthly permit': g.filter((x) => x.kind === 'permit' && offerType(x.offerId) === 'monthlyPermit').length,
        'Carpool permit': g.filter((x) => x.kind === 'carpoolPermit').length,
        'PT subsidy': g.filter((x) => offerType(x.offerId) === 'ptSubsidy').length,
        'Bike subsidy (3 years)': g.filter((x) => offerType(x.offerId) === 'bikeSubsidy').length,
        'Mobility budget': g.filter((x) => x.kind === 'budget').length,
      } as Record<string, number>;
    };
    const end = lastOfMonth(month) < svc.today() ? lastOfMonth(month) : svc.today();
    const now = holdersAt(end);
    const start = holdersAt(`${year}-01-01`);
    return {
      year,
      month,
      lines,
      net: { month: round2(lines.reduce((a, l) => a + l.month, 0)), yearToDate: round2(lines.reduce((a, l) => a + l.yearToDate, 0)) },
      byCostCentre: ccs.map((cc) => ({ costCentre: cc, month: sum([month], (l) => l.costCentre === cc), yearToDate: sum(upTo, (l) => l.costCentre === cc) })),
      byMonth: months.map((m) => ({ month: m, revenue: sum([m], (l) => l.chf > 0), cost: sum([m], (l) => l.chf < 0) })),
      holders: Object.keys(now).map((kind) => ({ kind, count: now[kind]!, changeYear: now[kind]! - (start[kind] ?? 0) })),
    };
  },
  'POST /api/finance/whatif': ({ svc, who, body }) => {
    svc.deskRead(who);
    const today = svc.today();
    const s = svc.settings;
    const permits = svc.db.all('grants').filter((g) => g.kind === 'permit' && activeOn(g, today));
    const out: WhatIfResult = { permitsLost: 0, permitsGained: 0, revenueChangeChf: 0, costChangeChf: 0, co2ChangeT: 0, people: [] };
    const subsidyFor = (emp: string, pctShare: number, cap: number) => {
      const r = svc.commuteOf(svc.employee(emp));
      return Math.min(cap, round2(((r?.modes.pt?.yearlyChf ?? 0) * pctShare) / 100));
    };
    if (body?.spacesPct) {
      // Fewer spaces: the permits of those with the best PT go first, and they take the PT subsidy.
      const n = Math.round((permits.length * Math.abs(body.spacesPct)) / 100);
      if (body.spacesPct < 0) {
        const ranked = permits.map((g) => ({ g, ratio: svc.commuteOf(svc.employee(g.employeeId))?.ptCarRatio ?? 99 })).sort((a, b) => a.ratio - b.ratio).slice(0, n);
        out.permitsLost = ranked.length;
        for (const { g } of ranked) {
          const r = svc.commuteOf(svc.employee(g.employeeId));
          out.revenueChangeChf -= (g.priceChf ?? 0) * 12;
          out.costChangeChf -= subsidyFor(g.employeeId, s.ptSubsidyPct, s.ptSubsidyCapChf);
          out.co2ChangeT -= ((r?.modes.car?.co2KgPerYear ?? 0) - (r?.modes.pt?.co2KgPerYear ?? 0)) / 1000;
          out.people.push({ employeeId: g.employeeId, change: 'losesPermit' }, { employeeId: g.employeeId, change: 'takesSubsidy' });
        }
      } else {
        const waiting = svc.db.all('requests').filter((r) => r.status === 'waitlisted' && r.period && r.period.to >= today).sort((a, b) => (a.placement?.rank ?? 1e9) - (b.placement?.rank ?? 1e9)).slice(0, n);
        out.permitsGained = waiting.length;
        for (const r of waiting) {
          const c = svc.commuteOf(svc.employee(r.employeeId));
          out.revenueChangeChf += (svc.db.get('offers', r.offerId)?.price?.chf ?? 0) * 12;
          out.co2ChangeT += ((c?.modes.car?.co2KgPerYear ?? 0) - (c?.modes.pt?.co2KgPerYear ?? 0)) / 1000;
          out.people.push({ employeeId: r.employeeId, change: 'gainsPermit' });
        }
      }
    }
    if (body?.permitPriceChf !== undefined) {
      for (const g of permits) out.revenueChangeChf += (body.permitPriceChf - (g.priceChf ?? 0)) * 12;
    }
    if (body?.ptSubsidyPct !== undefined || body?.ptSubsidyCapChf !== undefined) {
      const holders = svc.db.all('grants').filter((g) => g.kind === 'subsidy' && svc.db.get('offers', g.offerId)?.type === 'ptSubsidy' && activeOn(g, today));
      for (const g of holders) out.costChangeChf -= subsidyFor(g.employeeId, body.ptSubsidyPct ?? s.ptSubsidyPct, body.ptSubsidyCapChf ?? s.ptSubsidyCapChf) - (g.subsidyChf ?? 0);
    }
    return { ...out, revenueChangeChf: round2(out.revenueChangeChf), costChangeChf: round2(out.costChangeChf), co2ChangeT: round2(out.co2ChangeT) };
  },
  'GET /api/exports/payroll.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    const month = query.get('month') ?? svc.today().slice(0, 7);
    if (!MONTH.test(month)) badRequest('month is YYYY-MM');
    const rows = engine.payrollRows(svc.ledger(month));
    return toCsv(['month', 'employeeId', 'costCentre', 'permitFee', 'occasionalFee', 'releaseCredit', 'subsidies', 'net'], rows.map((r) => [r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net]));
  },

  'GET /api/insights/:siteId': ({ svc, who, params }) => {
    svc.deskRead(who);
    const site = svc.site(params.siteId);
    return insightsView(site.id, insightsInput(svc), { withIds: true });
  },
  'GET /api/insights/:siteId/hectares': async ({ svc, who, params }) => {
    svc.deskRead(who);
    return svc.fx.hectares(params.siteId);
  },
  'POST /api/insights/finders/:id/save': ({ svc, who, params, query, body }) => {
    svc.deskWrite(who);
    const id = FINDER_IDS.find((x) => x === params.id) ?? notFound(`finder ${params.id}`);
    if (!['tierRule', 'eligibilityRule', 'campaignList'].includes(body?.as)) badRequest('as is tierRule, eligibilityRule or campaignList');
    const name = body.name ?? FINDER_NAMES[id];
    if (body.as === 'campaignList') {
      const siteId = query.get('siteId') ?? undefined;
      const res = runFinder(id, insightsInput(svc), { ...(siteId ? { siteId } : {}), withIds: true });
      const campaign = { id: svc.db.nextId('campaign-'), name, employeeIds: res.employeeIds, createdAt: svc.now, finderId: id };
      svc.db.put('campaigns', campaign);
      return { campaign: { id: campaign.id, name, employeeIds: campaign.employeeIds } };
    }
    const rule = { id: svc.db.nextId('rule-'), name, condition: finderCondition(id, DEFAULT_INSIGHTS_OPTIONS), finderId: id };
    svc.db.put('savedRules', rule);
    return { rule };
  },

  'GET /api/modal-split': ({ svc, who, query }) => {
    svc.deskRead(who);
    const siteId = query.get('siteId') ?? undefined;
    const department = query.get('department') ?? undefined;
    return modalSplit(insightsInput(svc), { ...(siteId ? { siteId } : {}), ...(department ? { department } : {}) });
  },
  'GET /api/exports/scope3': ({ svc, who, query }) => {
    svc.deskRead(who);
    return scope3(insightsInput(svc), yearParam(query, Number(svc.today().slice(0, 4))));
  },
  'GET /api/exports/scope3.csv': ({ svc, who, query }) => {
    svc.deskRead(who);
    return scope3Csv(insightsInput(svc), yearParam(query, Number(svc.today().slice(0, 4))));
  },
};

