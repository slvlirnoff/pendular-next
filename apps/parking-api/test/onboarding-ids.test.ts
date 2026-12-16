/**
 * A company onboarded from blank with its own ids (no Demo SA id anywhere): every wizard call and
 * every desk screen route answers, and nothing reaches for lausanne-hq, renens or lhq-garage.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { demoOnboardingCalls, fillPath, ROUTES, type OnboardingView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
/** Demo ids and names swapped for another company's. */
const SWAP: [RegExp, string][] = [
  [/lausanne-hq/g, 'bern-office'],
  [/Lausanne HQ/g, 'Bern Office'],
  [/renens-lot/g, 'thun-lot'],
  [/renens-pr/g, 'thun-pr'],
  [/"renens"/g, '"thun"'],
  [/Renens/g, 'Thun'],
  [/lhq-garage/g, 'bo-garage'],
  [/demo-sa/g, 'acme'],
];
const swap = <T,>(x: T): T => {
  let s = JSON.stringify(x);
  for (const [a, b] of SWAP) s = s.replace(a, b);
  return JSON.parse(s) as T;
};

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // CSV and other files answer as text.
    }
    return { status: res.status, body: parsed as T };
  };
}

describe('onboarding a company with its own ids', () => {
  it('runs the wizard and opens every desk screen without a Demo SA id', async () => {
    const call = client();
    for (const c of swap(demoOnboardingCalls(fx))) {
      const [method, path] = c.key.split(' ') as [string, string];
      const r = await call(method, fillPath(path, c.params), c.body);
      expect(r.status, `${c.key} ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200);
    }
    const company = (await call<{ sites: { id: string }[] }>('GET', '/api/company')).body;
    expect(company.sites.map((s) => s.id).sort()).toEqual(['bern-office', 'thun']);
    const v = (await call<OnboardingView>('GET', '/api/onboarding')).body;
    expect(v.companyName).toBeTruthy();
    // Every desk GET without params answers without naming a demo id.
    for (const r of ROUTES.filter((x) => x.key.startsWith('GET ') && !x.key.includes(':') && x.screens.some((s) => /^A\d/.test(s)))) {
      const path = r.key.slice(4);
      const res = await call('GET', path);
      expect(res.status, `${r.key} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(500);
      expect(JSON.stringify(res.body), r.key).not.toMatch(/lausanne-hq|lhq-garage|renens-lot/);
    }
  }, 180_000);

  it('takes a staff file with no site column when the company has one site', async () => {
    const call = client();
    expect((await call('POST', '/api/demo/blank', { name: 'Solo Sàrl' })).status).toBe(200);
    const site = { name: 'Sion office', address: 'Rue de Lausanne 1, 1950 Sion', location: { lat: 46.233, lon: 7.36 }, openingHours: { from: '07:00', to: '19:00' }, arrivalWindow: { from: '07:30', to: '09:00' }, shifts: [] };
    const made = await call<{ id: string }>('POST', '/api/sites', site);
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const csv = 'id;prénom;nom;adresse;npa;localité\nS-1;Anna;Roh;Rue du Rhône 2;1950;Sion\nS-2;Luc;Fumeaux;Avenue de France 10;1950;Sion';
    const r = await call<{ added: number; errors: { message: string }[] }>('POST', '/api/employees/upload', { csv });
    expect(r.status).toBe(200);
    expect(r.body.errors).toEqual([]);
    expect(r.body.added).toBe(2);
    const e = (await call<{ employee?: { siteId: string }; siteId?: string }>('GET', '/api/employees/S-1')).body;
    expect((e.employee ?? e).siteId).toBe(made.body.id);
    // Two sites: the column is needed again.
    expect((await call('POST', '/api/sites', { ...site, name: 'Sierre office' })).status).toBe(200);
    const two = await call<{ errors: { message: string }[] }>('POST', '/api/employees/upload', { csv });
    expect(two.body.errors.map((x) => x.message)).toContain('No column is mapped to site');
  });

  it('the screens name no Demo SA id in code', () => {
    const root = fileURLToPath(new URL('../../..', import.meta.url));
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, f.name);
        if (f.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f.name) && !/i18n/.test(p))
          readFileSync(p, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              const code = line.replace(/\/\/.*$/, '').trim();
              if (!code.startsWith('*') && !code.startsWith('/*') && /['"`](lausanne-hq|lhq-garage|renens-lot|renens)['"`]/.test(code)) hits.push(`${p.slice(root.length)}:${i + 1}`);
            });
      }
    };
    for (const d of ['apps/parking-desk/src', 'apps/parking-me/src', 'packages/parking-ui/src']) walk(join(root, d));
    expect(hits).toEqual([]);
  });
});
