/**
 * Demo companies in one API (task Z1, 14 Dec 2026): a workspace per company, each its own app (Service,
 * state, clock, audit log, data jobs, files), so nothing of one company reaches another. A call names its
 * company with X-Demo-Company (or ?company= on a plain link); absent or unknown = the main company.
 * The sign-in page's list and e-mail sign-in look across all of them. Demo mode only.
 */
import { Hono } from 'hono';
import { DEMO_COMPANY_HEADER, PLANNED_DEMOS, type DemoCompanies, type DemoCompany } from '@pareto/parking/contract';
import type { ParkingApi } from './app.js';

export interface WorkspaceSpec {
  id: string;
  /** Opens the company's app (first call; kept after). */
  open(): Promise<ParkingApi>;
}

export interface Workspaces {
  app: Hono;
  ids: string[];
  /** The company's app (opened on first use). */
  get(id: string): Promise<ParkingApi>;
}

export function workspaces(main: ParkingApi, specs: WorkspaceSpec[]): Workspaces {
  const mainId = main.service.db.meta.company.id;
  const opened = new Map<string, Promise<ParkingApi>>([[mainId, Promise.resolve(main)]]);
  const byId = new Map(specs.filter((s) => s.id !== mainId).map((s) => [s.id, s]));
  const get = (id: string): Promise<ParkingApi> => {
    let p = opened.get(id);
    if (!p) {
      const spec = byId.get(id);
      if (!spec) return Promise.resolve(main);
      p = spec.open().catch((err) => {
        opened.delete(id);
        throw err;
      });
      opened.set(id, p);
    }
    return p;
  };
  const ids = [mainId, ...byId.keys()];

  /** Each company's own card (the first of its list). */
  let cards: Promise<DemoCompany[]> | null = null;
  const allCards = () =>
    (cards ??= Promise.all(
      ids.map(async (id) => {
        // A company that cannot open (its files folder, a broken state) is left off the list, not a 500 for all.
        try {
          const api = await get(id);
          const r = await api.app.request('/api/demo/companies');
          return ((await r.json()) as DemoCompanies).companies[0]!;
        } catch (err) {
          if (id === mainId) throw err;
          console.error(`demo company ${id} unavailable:`, err instanceof Error ? err.message : err);
          return null;
        }
      }),
    )
      .then((list) => list.filter((x): x is DemoCompany => !!x))
      .catch((err) => {
        cards = null;
        throw err;
      }));
  /** The company's app, or a 503 answer when it cannot open. */
  const appOf = async (id: string): Promise<ParkingApi | Response> => {
    try {
      return await get(id);
    } catch (err) {
      console.error(`demo company ${id} unavailable:`, err instanceof Error ? err.message : err);
      return new Response(JSON.stringify({ error: 'companyUnavailable', message: 'This demo company is not available on this server.' }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
  };
  /** The company an e-mail belongs to: its domain, or the longest company domain it ends with. */
  const companyOfEmail = (list: DemoCompany[], email: string): string => {
    const d = (email.trim().toLowerCase().split('@')[1] ?? '').replace(/^www\./, '');
    const hit = list.filter((c) => c.domain && (d === c.domain || d.endsWith(`.${c.domain}`))).sort((a, b) => b.domain.length - a.domain.length)[0];
    return hit?.id ?? mainId;
  };

  const app = new Hono();
  app.get('/api/demo/companies', async (c) => {
    const list = await allCards();
    const here = new Set(list.map((x) => x.id));
    return c.json({ companies: [...list, ...PLANNED_DEMOS.filter((p) => !here.has(p.id)).map((p) => ({ ...p, open: false, accounts: [] }))] } satisfies DemoCompanies);
  });
  app.post('/api/demo/sign-in', async (c) => {
    const text = await c.req.text();
    let email = '';
    try {
      email = String((JSON.parse(text || '{}') as { email?: unknown }).email ?? '');
    } catch {
      /* the company's app answers the bad body */
    }
    const id = email ? companyOfEmail(await allCards(), email) : mainId;
    const api = await appOf(id);
    if (api instanceof Response) return api;
    return api.app.request('/api/demo/sign-in', { method: 'POST', headers: c.req.raw.headers, body: text });
  });
  app.all('*', async (c) => {
    const id = c.req.header(DEMO_COMPANY_HEADER) ?? new URL(c.req.url).searchParams.get('company') ?? mainId;
    const api = await appOf(id);
    if (api instanceof Response) return api;
    // A reset or a new blank company changes a card: read them again next time.
    if (c.req.method !== 'GET' && /^\/api\/(demo\/(reset|blank|restore)|desk-users|company)/.test(new URL(c.req.url).pathname)) cards = null;
    return api.app.fetch(c.req.raw);
  });
  return { app, ids, get };
}
