/**
 * Review of B2 (PR 132): a replay of the run 4 setup test 1 steps that B2 fixes, through the API as
 * the desk forms send them: a blank company (50 staff, one site, one car park of 10 spaces), the
 * offer kinds filled by `withKindDefaults`, the checklist flags, an unused offer renamed while it
 * sits in an exclusivity group and has its own payroll wage type, and the staff upload checks.
 */
import { describe, expect, it } from 'vitest';
import { withKindDefaults, type OnboardingView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { CarPark, Offer, SpacePool } from '@pareto/parking/types';
import { createApp } from '../src/app.js';

const fx = loadFixtures();

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
}

const site = (name: string) => ({ name, address: `Rue de la Plaine 2, 1400 ${name}`, location: { lat: 46.778, lon: 6.641 }, openingHours: { from: '07:00', to: '19:00' }, arrivalWindow: { from: '07:30', to: '09:00' }, shifts: [] });
const keys = (v: OnboardingView) => v.steps.flatMap((s) => s.problems.map((p) => p.key));

describe('B2 replay: setup test 1 on a blank company', () => {
  it('builds offers from the kind defaults, flags what is missing, renames, uploads', async () => {
    const call = client();
    expect((await call('POST', '/api/demo/blank', { name: 'Alpina Outils', lang: 'en' })).status).toBe(200);
    const siteId = (await call<{ id: string }>('POST', '/api/sites', site('Yverdon'))).body.id;
    const cpRes = await call<CarPark>('POST', '/api/carparks', {
      siteId, name: 'Yverdon yard', address: 'Rue de la Plaine 2', location: { lat: 46.778, lon: 6.641 }, kind: 'owned', accessHours: { from: '06:00', to: '20:00' }, totalSpaces: 10, walkToSiteMin: 1,
      pools: [{ category: 'yearly', spaces: 8, purpose: 'yearly' }, { category: 'occasional', spaces: 2, purpose: 'occasional' }],
    });
    expect(cpRes.status, JSON.stringify(cpRes.body)).toBe(200);
    const co = (await call<{ carParks: CarPark[]; pools: SpacePool[] }>('GET', '/api/company')).body;
    const ctx = { carParks: co.carParks, pools: co.pools };

    // S5a / S9: picking a kind fills process, period, unit and the site's car park.
    const draft: Omit<Offer, 'id'> = { type: 'occasional', name: { fr: 'Yearly permit', en: 'Yearly permit' }, description: { fr: '' }, siteIds: [siteId], carParkIds: [], eligibility: null, process: 'firstCome', calendar: { period: 'day' }, documents: [], declaredFields: [], active: true, price: { chf: 60, unit: 'day' } } as Omit<Offer, 'id'>;
    const yearly = withKindDefaults(draft, 'yearlyPermit', ctx);
    expect(yearly).toMatchObject({ process: 'tieredRound', calendar: { period: 'calendarYear' }, price: { chf: 60, unit: 'month' }, carParkIds: [cpRes.body.id] });
    const y = await call<Offer>('POST', '/api/offers', { ...yearly, name: { fr: 'Yearly permit', en: 'Yearly permit' } });
    expect(y.status, JSON.stringify(y.body)).toBe(200);
    const occ = withKindDefaults({ ...draft, name: { fr: 'Day parking' } }, 'occasional', ctx);
    expect(occ).toMatchObject({ process: 'firstCome', calendar: { period: 'day' }, price: { unit: 'day' } });
    expect((await call('POST', '/api/offers', { ...occ, name: { fr: 'Parking du jour', en: 'Day parking' } })).status).toBe(200);
    // Subsidies: no price, no car park; bike subsidy once in 3 years.
    const bike = withKindDefaults({ ...draft, name: { fr: 'Bike' } }, 'bikeSubsidy', ctx);
    expect(bike.price).toBeUndefined();
    expect(bike.carParkIds).toEqual([]);
    expect(bike.subsidy).toMatchObject({ per: 'purchase', everyYears: 3 });

    // S2: the checklist no longer says "Done" while nothing can run; it names what to look at.
    const v = (await call<OnboardingView>('GET', '/api/onboarding')).body;
    expect(v.ready).toBe(false);
    expect(keys(v)).toContain('offerNoDates');
    expect(keys(v)).not.toContain('offerNoParks');
    expect(v.steps.find((s) => s.id === 'travel')!.problems.map((p) => p.text).join()).not.toMatch(/no travel policy/i);

    // R5: a two-site yearly permit is cut to one site by the kind defaults (the form), no 400.
    const site2 = (await call<{ id: string }>('POST', '/api/sites', site('Orbe'))).body.id;
    expect(withKindDefaults({ ...draft, siteIds: [siteId, site2] }, 'yearlyPermit', ctx).siteIds).toEqual([siteId]);

    // Y15: an unused offer renamed: its id moves, and its exclusivity group and payroll wage type follow.
    const pt = await call<Offer>('POST', '/api/offers', { ...withKindDefaults({ ...draft, name: { fr: 'x' } }, 'ptSubsidy', ctx), name: { fr: 'x' }, subsidy: { pct: 50, per: 'year' } });
    expect(pt.body.id).toBe('x');
    expect((await call('PUT', '/api/exclusivity-groups', [{ id: 'g1', name: { fr: 'Un des deux' }, rule: 'oneOf', offerIds: [y.body.id, 'x'] }])).status).toBe(200);
    const cfg = (await call<{ config: Record<string, any> }>('GET', '/api/company/config')).body.config;
    const wage = { code: '5420', label: 'PT subsidy' };
    const saved = await call('PUT', '/api/company/config', { ...cfg, payroll: { ...(cfg.payroll ?? {}), byOffer: { x: wage } } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const renamed = await call<Offer>('PUT', '/api/offers/x', { ...pt.body, name: { fr: 'Abonnement TP', en: 'PT pass' } });
    expect(renamed.body.id).toBe('pt-pass');
    const groups = (await call<{ exclusivityGroups: { offerIds: string[] }[] }>('GET', '/api/offers')).body.exclusivityGroups;
    expect(groups[0]!.offerIds).toEqual([y.body.id, 'pt-pass']);
    const after = (await call<{ config: { payroll?: { byOffer?: Record<string, unknown> } } }>('GET', '/api/company/config')).body.config;
    expect(after.payroll?.byOffer).toEqual({ 'pt-pass': wage });

    // S11 / R11 / R13: 50 staff with two shared e-mails and "Usual start"/"Usual end" headers.
    const rows = Array.from({ length: 50 }, (_, i) => {
      const n = String(i + 1).padStart(3, '0');
      const mail = i === 10 || i === 20 ? 'info@alpina.ch' : `p${n}@alpina.ch`;
      return `A-${n};P${n};Test;${mail};Rue du Lac ${i + 1};1400;Yverdon;${i % 2 ? 'Atelier' : 'Bureau'};${siteId === undefined ? '' : 'Yverdon'};07:30;16:30;2019-03-01`;
    });
    const csv = ['id;prénom;nom;e-mail;adresse;npa;localité;département;site;Usual start;Usual end;Hired on', ...rows].join('\n');
    const up = await call<{ added: number; errors: unknown[]; warnings?: { kind: string; line: number }[]; mapping: Record<string, string>; hrFieldsMapped?: string[] }>('POST', '/api/employees/upload', { csv, mapping: undefined });
    expect(up.status, JSON.stringify(up.body).slice(0, 500)).toBe(200);
    expect(up.body.mapping).toMatchObject({ 'Usual start': 'start', 'Usual end': 'end', 'Hired on': 'hiredOn' });
    expect(up.body.warnings?.map((w) => [w.line, w.kind])).toEqual([[22, 'duplicateEmail']]);
    expect(up.body.hrFieldsMapped).toEqual(expect.arrayContaining(['department', 'hiredOn', 'seniorityYears']));
  });
});
