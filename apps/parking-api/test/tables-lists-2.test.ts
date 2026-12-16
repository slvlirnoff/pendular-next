/**
 * Tables review, the other lists (TB3-TB7): the licences list on the server (search, filters, sort,
 * page), the search rule of every list, and the export of a list read from its own route.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { exportRowId, pathValue, textMatches } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const app = createApp(fx);
const get = async (path: string, user = 'desk-mobility') => {
  const res = await app.request(path, { headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' } });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, body: type.includes('json') ? await res.json() : await res.text() } as { status: number; type: string; body: any };
};

describe('search and paths', () => {
  it('matches every word in some field, accents, case and plate spaces ignored', () => {
    expect(textMatches('ines vd', ['Inès Morel', 'VD 123 456'])).toBe(true);
    expect(textMatches('vd123', ['VD 123 456'])).toBe(true);
    expect(textMatches('ines zz', ['Inès Morel'])).toBe(false);
    expect(textMatches('', [])).toBe(true);
  });
  it('reads a path in a row and never walks into the prototype', () => {
    expect(pathValue({ a: { b: 3 } }, 'a.b')).toBe(3);
    expect(pathValue({}, '__proto__.x')).toBeUndefined();
    expect(exportRowId('gate', { plate: 'VD 1', name: 'X' })).toBe('VD 1');
    expect(exportRowId('crews', { crew: { id: 'C1' } })).toBe('C1');
  });
});

describe('driving licences list', () => {
  it('answers every row without a page (as before), one page with one', async () => {
    const all = (await get('/api/fleet/licences', 'desk-fleet')).body;
    expect(all.rows.length).toBe(all.counts.onFile);
    const p = (await get('/api/fleet/licences?page=1&pageSize=5', 'desk-fleet')).body;
    expect(p.rows).toHaveLength(Math.min(5, all.rows.length));
    expect(p.total).toBe(all.rows.length);
  });
  it('filters by state, category and search, and sorts by end date', async () => {
    const all = (await get('/api/fleet/licences', 'desk-fleet')).body;
    const expired = (await get('/api/fleet/licences?state=expired&pageSize=200', 'desk-fleet')).body;
    expect(expired.total).toBe(all.counts.expired);
    expect(expired.rows.every((r: any) => r.state === 'expired')).toBe(true);
    const b = (await get('/api/fleet/licences?cat=B&pageSize=200', 'desk-fleet')).body;
    expect(b.rows.every((r: any) => r.licence.categories.includes('B'))).toBe(true);
    expect(b.total).toBe(all.byCategory.B);
    const one = all.rows[0];
    const hit = (await get(`/api/fleet/licences?q=${encodeURIComponent(one.employeeId)}`, 'desk-fleet')).body;
    expect(hit.rows.map((r: any) => r.employeeId)).toContain(one.employeeId);
    const until = (await get('/api/fleet/licences?sort=until&pageSize=200', 'desk-fleet')).body.rows.map((r: any) => r.licence.expiresOn ?? '9999-12-31');
    expect(until).toEqual([...until].sort());
  });
});

describe('export of a list read from its route', () => {
  it('exports the licences with path columns, words for values and only the ids asked', async () => {
    const all = (await get('/api/fleet/licences', 'desk-fleet')).body;
    const ids = all.rows.slice(0, 3).map((r: any) => r.employeeId);
    const q = new URLSearchParams({ list: 'licences', cols: 'employeeId:Id|name:Name|licence.categories:Cats|state:State', values: 'state.expired:Expired|state.valid:Valid', ids: ids.join(',') });
    const csv = await get(`/api/exports/list.csv?${q}`, 'desk-fleet');
    expect(csv.status).toBe(200);
    const lines = (csv.body as string).trim().split('\r\n');
    expect(lines[0]).toBe('Id;Name;Cats;State');
    expect(lines).toHaveLength(4);
    expect(lines.slice(1).map((l) => l.split(';')[0])).toEqual(ids);
    expect(lines.slice(1).every((l) => !/;(expired|valid)$/.test(l))).toBe(true);
  });
  it('exports the crews and the desk users as xlsx; refuses a bad column and a role that cannot read the list', async () => {
    const x = await get(`/api/exports/list.xlsx?${new URLSearchParams({ list: 'crews', cols: 'crew.id:Id|driver.name:Driver|passengers:Passengers' })}`);
    expect(x.status).toBe(200);
    expect((await get(`/api/exports/list.xlsx?${new URLSearchParams({ list: 'deskUsers', cols: 'name:Name|role:Role' })}`)).status).toBe(200);
    expect((await get(`/api/exports/list.csv?${new URLSearchParams({ list: 'crews', cols: '__proto__.x:X' })}`)).status).toBe(400);
    expect((await get(`/api/exports/list.csv?${new URLSearchParams({ list: 'licences', cols: 'name:Name' })}`, 'desk-viewer')).status).toBe(403);
  });
});

describe('export by role', () => {
  it('lets reception export its gate list, never the staff list', async () => {
    const q = (list: string, cols: string, extra: Record<string, string> = {}) => `/api/exports/list.csv?${new URLSearchParams({ list, cols, ...extra })}`;
    const park = 'lhq-garage';
    expect((await get(q('gate', 'plate:Plate|name:Name', { carParkId: park }), 'desk-reception')).status).toBe(200);
    expect((await get(q('employees', 'id:Id|name:Name'), 'desk-reception')).status).toBe(403);
  });
});
