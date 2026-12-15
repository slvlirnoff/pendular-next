/**
 * B2 (run 4 setup tests, Y15 + Y16) on the API: a blank company in the desk's language, upload
 * checks and the HR mapping they fill, tier policies refusing unmapped HR fields, an unused offer's
 * id following its name, pool vehicle duplicates and delete, the empty travel preview.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': 'desk-mobility' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
}

const site = { name: 'Yverdon', address: 'Rue des Pêcheurs 8, 1400 Yverdon', location: { lat: 46.778, lon: 6.641 }, openingHours: { from: '07:00', to: '19:00' }, arrivalWindow: { from: '07:30', to: '09:00' }, shifts: [] };

async function blankWithSite(call: ReturnType<typeof client>) {
  expect((await call('POST', '/api/demo/blank', { name: 'Alpina Outils', lang: 'en' })).status).toBe(200);
  const s = await call<{ id: string }>('POST', '/api/sites', site);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return s.body.id;
}

describe('B2 setup and upload checks (API)', () => {
  it('a blank company starts in the desk language', async () => {
    const call = client();
    await blankWithSite(call);
    expect((await call<{ company: { languages: string[] } }>('GET', '/api/company')).body.company.languages).toEqual(['en']);
  });

  it('upload: two headers on one field is refused; duplicates and odd e-mails are reported; the HR mapping is filled', async () => {
    const call = client();
    await blankWithSite(call);
    const twice = await call<{ errors: { line: number; message: string }[] }>('POST', '/api/employees/upload', { csv: 'id;address;town;Usual start;Hired on\nA-1;Rue 1;Yverdon;08:00;2020-01-01', mapping: { id: 'id', address: 'address', town: 'town', 'Usual start': 'hiredOn', 'Hired on': 'hiredOn' }, dryRun: true });
    expect(twice.body.errors[0]!.message).toMatch(/Usual start and Hired on are both mapped to hiredOn/);
    const csv = [
      'id;prénom;nom;e-mail;adresse;npa;localité;département;Usual start;Usual end;Plaque',
      'A-001;Emma;Vuille;emma.vuille@alpina.ch;Rue des Moulins 20;1400;Yverdon;Atelier;07:15;16:30;VD 100 001',
      'A-026;Emma;Vuille;emma.vuille@alpina.ch;Rue du Lac 9;1400;Yverdon;Atelier;08:00;17:00;VD 100 001',
      'A-027;Rémi;Michaud;rémi.michaud@alpina.ch;Rue du Lac 11;1400;Yverdon;Bureau;08:00;17:00;',
    ].join('\n');
    const r = await call<{ added: number; warnings: { line: number; kind: string }[]; hrFieldsMapped: string[]; mapping: Record<string, string> }>('POST', '/api/employees/upload', { csv });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.added).toBe(3);
    expect(r.body.mapping['Usual start']).toBe('start');
    expect(r.body.mapping['Usual end']).toBe('end');
    expect(r.body.warnings.map((w) => [w.line, w.kind])).toEqual([
      [3, 'duplicateEmail'],
      [3, 'duplicatePlate'],
      [4, 'oddEmail'],
    ]);
    expect(r.body.hrFieldsMapped).toEqual(['department']);
    const cfg = (await call<{ config: { hrFields: Record<string, { source: string; column: string }> } }>('GET', '/api/company/config')).body.config;
    expect(cfg.hrFields.department).toEqual({ source: 'upload', column: 'département' });
    const e = (await call<{ employee: { workPattern: { start: string; end: string }; vehicles?: { plate: string }[] } }>('GET', '/api/employees/A-001')).body.employee;
    expect(e.workPattern).toMatchObject({ start: '07:15', end: '16:30' });
    expect(e.vehicles).toEqual([{ plate: 'VD 100 001', kind: 'car' }]);
    // Seniority is not in this company's HR data now: a tier ranked by it is refused (R13).
    const policy = { id: 'yv', name: { fr: 'Paliers' }, tiers: [{ id: 'open', name: { fr: 'Tous' }, who: { all: [] }, rankedBy: [{ field: 'seniorityYears', dir: 'desc' }], poolIds: [], ifNotGranted: 'waitlist' }], waitlistRankedBy: [], renewalTier: false, departmentFloorPct: null, lotterySeed: 1 };
    const p = await call<{ message: string }>('PUT', '/api/round-policies/yv', policy);
    expect(p.status).toBe(400);
    expect(p.body.message).toMatch(/seniorityYears is not in your HR data/);
  });

  it("an unused offer's id follows its name; a used one keeps it", async () => {
    const call = client();
    const siteId = await blankWithSite(call);
    const body = { type: 'ptSubsidy', name: { fr: 'x' }, description: { fr: '' }, siteIds: [siteId], carParkIds: [], eligibility: null, process: 'instant', calendar: { period: 'calendarYear' }, documents: ['ptReceipt'], declaredFields: [], active: true, subsidy: { pct: 50, per: 'year' } };
    const made = await call<{ id: string }>('POST', '/api/offers', body);
    expect(made.body.id).toBe('x');
    const renamed = await call<{ id: string }>('PUT', '/api/offers/x', { ...body, name: { fr: 'Subvention TP', en: 'PT subsidy' } });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(renamed.body.id).toBe('pt-subsidy');
    expect((await call('GET', '/api/offers/x')).status).toBe(404);
    // The demo's offers have requests: their ids stay.
    const demo = client();
    const occ = (await demo<Record<string, unknown>>('GET', '/api/offers/occasional')).body;
    const kept = await demo<{ id: string }>('PUT', '/api/offers/occasional', { ...occ, name: { ...(occ.name as object), en: 'Day parking' } });
    expect(kept.body.id).toBe('occasional');
  });

  it('fleet vehicles: the same plate or space twice is refused; an unused one can be deleted', async () => {
    const call = client();
    const zoe = (await call<Record<string, unknown>>('GET', '/api/fleet/vehicles/FV-02')).body;
    const v = (zoe.vehicle ?? zoe) as Record<string, unknown>;
    const { id: _id, odometerKm: _o, energyPct: _e, bookableByText: _b, ...body } = v;
    const twice = await call<{ message: string }>('POST', '/api/fleet/vehicles', { ...body, name: 'Zoe again' });
    expect(twice.status).toBe(409);
    expect(twice.body.message).toMatch(/already/);
    const made = await call<{ id: string }>('POST', '/api/fleet/vehicles', { ...body, name: 'New car', plate: 'VD 777 777', space: 'F42' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await call('DELETE', `/api/fleet/vehicles/${made.body.id}`)).status).toBe(200);
    expect((await call('DELETE', '/api/fleet/vehicles/FV-02')).status).toBe(409);
  });

  it('the travel policy preview of a company with no trip is empty, not a 404 (R10)', async () => {
    const call = client();
    await blankWithSite(call);
    const r = await call<{ tripId: string; options: unknown[] }>('POST', '/api/travel/policy/preview', { policy: {} });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ tripId: '', options: [] });
  });
});
