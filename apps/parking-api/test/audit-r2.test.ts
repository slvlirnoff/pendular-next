/** R2 (run 5 Part A, C-04): settings lock on offers and car parks, export reasons, item filter, history links, reception reads. */
import { describe, expect, it } from 'vitest';
import type { AuditEvent, AuditHistory, AuditPage } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

async function client() {
  const api = await openApp(fx, { auditClock: () => new Date('2026-12-10T10:00:00Z') });
  const call = async (method: string, path: string, user = 'desk-mobility', reason?: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json', 'X-Demo-User': user };
    if (reason) headers['X-Audit-Reason'] = reason;
    const res = await api.app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* a file */
    }
    return { status: res.status, json };
  };
  const saved = (api.store.audit as unknown as { saved: AuditEvent[] }).saved;
  const lines = async () => {
    await api.service.auditLog!.flush();
    return saved;
  };
  return { api, call, lines };
}

describe('R2: settings lock covers offers and car parks', () => {
  it('a frozen offer or car park change asks why; with a reason it is saved and logged with it', async () => {
    const { call, lines } = await client();
    // The demo has published rounds: the settings are frozen.
    expect((await call('GET', '/api/settings/lock')).json.state).toBe('frozen');
    const offer = (await call('GET', '/api/offers')).json.offers[0];
    const refused = await call('PUT', `/api/offers/${offer.id}`, 'desk-mobility', undefined, offer);
    expect(refused).toMatchObject({ status: 400, json: { error: 'reasonRequired' } });
    const park = (await call('GET', '/api/company')).json.carParks[0];
    const { id: _id, ...body } = park;
    expect((await call('PUT', `/api/carparks/${park.id}`, 'desk-mobility', undefined, { ...body, pools: [] })).json.error).toBe('reasonRequired');
    const ok = await call('PUT', `/api/offers/${offer.id}`, 'desk-mobility', 'Wording fix asked by HR', offer);
    expect(ok.status).toBe(200);
    const line = (await lines()).find((l) => l.action === 'offer.change');
    expect(line?.why?.reason).toBe('Wording fix asked by HR');
  });

  it('open settings: offer changes go without asking and carry the opening reason', async () => {
    const { call, lines } = await client();
    expect((await call('POST', '/api/settings/open', 'desk-mobility', undefined, { reason: 'Offers for 2027' })).status).toBe(200);
    const offer = (await call('GET', '/api/offers')).json.offers[0];
    expect((await call('PUT', `/api/offers/${offer.id}`, 'desk-mobility', undefined, offer)).status).toBe(200);
    expect((await lines()).find((l) => l.action === 'offer.change')?.why?.reason).toBe('Offers for 2027');
  });
});

describe('R2 (C-04): exports with personal data say why', () => {
  it('refuses a desk export with no reason; logs the reason given', async () => {
    const { call, lines } = await client();
    expect((await call('GET', '/api/exports/address-corrections.xlsx')).json).toMatchObject({ error: 'reasonRequired' });
    expect((await call('GET', '/api/exports/payroll.csv?month=2026-11')).json).toMatchObject({ error: 'reasonRequired' });
    expect((await call('GET', '/api/exports/address-corrections.xlsx', 'desk-mobility', 'HR sync of December')).status).toBe(200);
    const line = (await lines()).find((l) => l.category === 'export' && l.file?.name?.startsWith('address-corrections'));
    expect(line?.why?.reason).toBe('HR sync of December');
  });

  it('anonymous reports download without a reason and are still logged as exports', async () => {
    const { call, lines } = await client();
    expect((await call('GET', '/api/exports/scope3.csv')).status).toBe(200);
    expect((await call('GET', '/api/exports/scope3-cat6.xlsx?year=2026')).status).toBe(200);
    const exports = (await lines()).filter((l) => l.category === 'export');
    expect(exports.length).toBeGreaterThanOrEqual(2);
  });
});

describe('R2 (A-02, A-10, A-03): finding lines', () => {
  it('filters the log by an item id, any kind', async () => {
    const { call } = await client();
    const offer = (await call('GET', '/api/offers')).json.offers[0];
    await call('PUT', `/api/offers/${offer.id}`, 'desk-mobility', 'test', offer);
    const page = (await call('GET', `/api/audit?id=${offer.id.toLowerCase()}`, 'desk-audit')).json as AuditPage;
    expect(page.events.length).toBeGreaterThan(0);
    expect(page.events.every((l) => l.subjects.some((s) => s.id === offer.id))).toBe(true);
  });

  it("an attribution's history lists its request's lines too", async () => {
    const { call } = await client();
    const g = (await call('GET', '/api/grants?state=active', 'desk-mobility')).json.rows[0];
    const gid: string = g.grant?.id ?? g.id;
    const rid: string = g.grant?.requestId ?? g.requestId;
    expect((await call('POST', `/api/requests/${rid}/messages`, 'desk-mobility', 'test', { kind: 'text', body: 'Your space runs to 31 Dec.' })).status).toBe(200);
    const h = (await call('GET', `/api/audit/history/grant/${gid}`, 'desk-audit')).json as AuditHistory;
    expect(h.events.some((l) => l.subjects.some((s) => s.kind === 'request' && s.id === rid))).toBe(true);
  });

  it("reception's name look-up is a read of the people it showed", async () => {
    const { call, lines } = await client();
    expect((await call('GET', '/api/reception/plate?plate=Bianchi', 'desk-reception')).status).toBe(200);
    const read = (await lines()).find((l) => l.source.route === 'GET /api/reception/plate');
    expect(read?.subjects.filter((s) => s.kind === 'person').length).toBeGreaterThan(0);
  });
});
