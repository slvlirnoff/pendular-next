import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

describe('parking API skeleton', () => {
  const app = createApp(loadFixtures());

  it('answers /api/health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, service: 'parking-api', dataSource: 'synthetic' });
  });

  it('answers contract routes from the fixtures', async () => {
    const res = await app.request('/api/desk/inbox', { headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
    const csv = await app.request('/api/exports/payroll.csv?month=2026-12');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const post = await app.request('/api/demo/clock', { method: 'POST', body: JSON.stringify({ now: '2026-12-09T15:00:00+01:00' }), headers: { 'content-type': 'application/json' } });
    expect(await post.json()).toMatchObject({ now: '2026-12-09T15:00:00+01:00' });
  });

  it('says 404 outside the contract', async () => {
    expect((await app.request('/api/nope')).status).toBe(404);
  });
});

describe('parking API input checks', () => {
  const app = createApp(loadFixtures());

  it('answers 400 to a body that is not JSON', async () => {
    const res = await app.request('/api/demo/clock', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
  });

  it('reads no file outside data/demo', async () => {
    const res = await app.request('/api/insights/x%2F..%2F..%2F..%2Fpackage/hectares', { headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(await res.json()).toBeNull();
    const trip = await app.request('/api/employees/E-0001/trips?date=..%2F..%2Fcompany', { headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(await trip.json()).toBeNull();
  });
});
