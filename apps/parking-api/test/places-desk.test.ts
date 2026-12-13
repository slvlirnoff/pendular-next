/**
 * Business trips › Places (Cyprien 13 Dec): the desk and HR list, add, change and archive the
 * company's places (customers, suppliers). An archived place is off the search for new trips; its
 * past trips keep it. Same on the parking API and the fixture API.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type DeskPlaceRow, type PlaceHit } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Place } from '@pareto/parking/types';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body, as = 'desk-mobility') => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx);
  return async (method, path, body, as = 'desk-mobility') => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': as }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

const NEW = { name: 'Broye Précision SA', kind: 'customer', address: 'Route de l’Industrie 8', town: 'Payerne', location: { lat: 46.8165, lon: 6.9381 }, costCentre: 'CC-510', contact: { name: 'Anne Pittet', phone: '+41 26 660 11 22' } };

describe.each([
  ['API', realApi],
  ['mock', mockApi],
] as const)('%s: Business trips › Places', (_name, make) => {
  it('lists the company places with their trips', async () => {
    const call = make();
    const rows = (await call<DeskPlaceRow[]>('GET', '/api/desk/places')).body;
    expect(rows.length).toBe(fx.fleet!.places.filter((p) => p.owner === 'company').length);
    expect(rows.every((r) => r.place.owner === 'company')).toBe(true);
    expect(rows.some((r) => r.trips > 0 && r.lastTripOn)).toBe(true);
    const customers = (await call<DeskPlaceRow[]>('GET', '/api/desk/places?kind=customer')).body;
    expect(customers.length).toBeGreaterThan(0);
    expect(customers.every((r) => r.place.kind === 'customer')).toBe(true);
  });

  it('the desk adds a customer with its contact (HR reads only, F10); it is on the employees’ search', async () => {
    const call = make();
    expect((await call('POST', '/api/places', NEW, 'desk-hr')).status).toBe(403);
    const add = await call<Place>('POST', '/api/places', NEW, 'desk-mobility');
    expect(add.status).toBe(200);
    expect(add.body).toMatchObject({ name: 'Broye Précision SA', owner: 'company', contact: { name: 'Anne Pittet', phone: '+41 26 660 11 22' } });
    const hits = (await call<PlaceHit[]>('GET', '/api/places?q=broye', undefined, 'E-0001')).body;
    expect(hits.some((h) => h.place?.id === add.body.id)).toBe(true);
  });

  it('changes a place, archives it (off the search, listed apart), and brings it back', async () => {
    const call = make();
    const id = (await call<Place>('POST', '/api/places', NEW)).body.id;
    const edit = await call<Place>('PUT', `/api/places/${id}`, { name: 'Broye Précision', costCentre: '', contact: { name: 'Marc Rossier' } });
    expect(edit.status).toBe(200);
    expect(edit.body.name).toBe('Broye Précision');
    expect(edit.body.costCentre).toBeUndefined();
    expect(edit.body.contact).toEqual({ name: 'Marc Rossier' });
    expect(edit.body.location).toEqual(NEW.location);
    const gone = await call<Place>('PUT', `/api/places/${id}`, { archived: true });
    expect(gone.body.archivedOn).toBe('2026-12-09');
    expect((await call<PlaceHit[]>('GET', '/api/places?q=broye', undefined, 'E-0001')).body.some((h) => h.place?.id === id)).toBe(false);
    expect((await call<DeskPlaceRow[]>('GET', '/api/desk/places')).body.some((r) => r.place.id === id)).toBe(false);
    expect((await call<DeskPlaceRow[]>('GET', '/api/desk/places?archived=1')).body.map((r) => r.place.id)).toContain(id);
    const back = await call<Place>('PUT', `/api/places/${id}`, { archived: false });
    expect(back.body.archivedOn).toBeUndefined();
  });

  it('finance reads but cannot change; an employee’s own place is not the desk’s to change', async () => {
    const call = make();
    expect((await call('GET', '/api/desk/places', undefined, 'desk-finance')).status).toBe(200);
    expect((await call('POST', '/api/places', NEW, 'desk-finance')).status).toBe(403);
    const own = await call<Place>('POST', '/api/me/places', { ...NEW, name: 'Chez ma sœur' }, 'E-0001');
    expect((await call('PUT', `/api/places/${own.body.id}`, { name: 'x' })).status).toBe(404);
  });
});
