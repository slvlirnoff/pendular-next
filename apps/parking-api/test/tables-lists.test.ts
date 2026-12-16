/**
 * Tables review (Cyprien 15 Dec 2026): one list contract (q, sort, page, pageSize, named filters)
 * on the staff, attributions and requests lists, and the export of a whole list.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { nextSort, parseSort, ratioBand, sortRows, toCsv } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const app = createApp(fx);
const get = async (path: string, user = 'desk-mobility') => {
  const res = await app.request(path, { headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' } });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, body: type.includes('json') ? await res.json() : await res.text() } as { status: number; type: string; body: any };
};

describe('list contract helpers', () => {
  it('parses a sort and cycles a head: first direction, reversed, default', () => {
    expect(parseSort('-ratio', ['ratio'])).toEqual({ key: 'ratio', dir: 'desc' });
    expect(parseSort('nope', ['ratio'])).toBeUndefined();
    const a = nextSort(undefined, 'ratio', 'desc');
    const b = nextSort(a, 'ratio', 'desc');
    expect([a, b, nextSort(b, 'ratio', 'desc')]).toEqual([{ key: 'ratio', dir: 'desc' }, { key: 'ratio', dir: 'asc' }, undefined]);
  });
  it('sorts stably, rows without a value last in both directions', () => {
    const rows = [{ v: 2 }, { v: null }, { v: 5 }, { v: 2 }];
    const val = (r: { v: number | null }) => r.v;
    expect(sortRows(rows, { key: 'v', dir: 'asc' }, val).map((r) => r.v)).toEqual([2, 2, 5, null]);
    expect(sortRows(rows, { key: 'v', dir: 'desc' }, val).map((r) => r.v)).toEqual([5, 2, 2, null]);
  });
  it('puts ratios in their band and writes a CSV that a spreadsheet never runs', () => {
    expect([ratioBand(1.2), ratioBand(1.5), ratioBand(2.5), ratioBand(2.6), ratioBand(null)]).toEqual(['lt15', '15to25', '15to25', 'gt25', null]);
    expect(toCsv(['a', 'b'], [['=1+1', 'x;y']])).toBe("a;b\r\n'=1+1;\"x;y\"\r\n");
  });
});

describe('staff list', () => {
  it('sorts by PT/car ratio, highest first, and filters by ratio band with counts', async () => {
    const all = (await get('/api/employees?pageSize=200&sort=-ratio')).body;
    const ratios = all.rows.map((r: any) => r.ptCarRatio).filter((x: number | null) => x !== null);
    expect(ratios).toEqual([...ratios].sort((a: number, b: number) => b - a));
    expect(all.byRatio.lt15 + all.byRatio['15to25'] + all.byRatio.gt25).toBeGreaterThan(0);
    const over = (await get('/api/employees?pageSize=200&ratio=gt25')).body;
    expect(over.total).toBe(all.byRatio.gt25);
    expect(over.rows.every((r: any) => r.ptCarRatio > 2.5)).toBe(true);
  });
  it('sorts by name both ways and pages', async () => {
    const asc = (await get('/api/employees?pageSize=5&sort=name')).body;
    const desc = (await get('/api/employees?pageSize=5&sort=-name')).body;
    expect(asc.rows[0].name.localeCompare(asc.rows[1].name, 'fr', { sensitivity: 'base' })).toBeLessThanOrEqual(0);
    expect(desc.rows[0].name.localeCompare(asc.rows[0].name, 'fr', { sensitivity: 'base' })).toBeGreaterThan(0);
    const p2 = (await get('/api/employees?pageSize=5&page=2&sort=name')).body;
    expect(p2.page).toBe(2);
    expect(p2.rows[0].id).not.toBe(asc.rows[0].id);
  });
});

describe('attributions and requests', () => {
  it('sorts attributions by end date and pages with page/pageSize', async () => {
    const r = (await get('/api/grants?state=all&sort=to&page=1&pageSize=20')).body;
    expect(r.pageSize).toBe(20);
    const ends = r.rows.map((g: any) => g.endedOn ?? g.to);
    expect(ends).toEqual([...ends].sort());
    const p2 = (await get('/api/grants?state=all&sort=to&page=2&pageSize=20')).body;
    expect(p2.offset).toBe(20);
    expect((p2.rows[0].endedOn ?? p2.rows[0].to) >= ends[ends.length - 1]).toBe(true);
  });
  it('sorts requests by person', async () => {
    const r = (await get('/api/desk/requests?state=all&sort=person&pageSize=30')).body;
    const names = r.rows.map((x: any) => x.employee.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })));
  });
});

describe('export of a whole list', () => {
  it('exports every matching row, not the page, with the headers and value words asked', async () => {
    const list = (await get('/api/employees?pageSize=1&segment=goodPt')).body;
    const csv = await get(`/api/exports/list.csv?list=employees&segment=goodPt&sort=name&cols=${encodeURIComponent('id:N°|name:Nom|segment:Profil')}&values=${encodeURIComponent('segment.goodPt:Bonne desserte TP')}`);
    expect(csv.status).toBe(200);
    const lines = String(csv.body).trim().split('\r\n');
    expect(lines[0]).toBe('N°;Nom;Profil');
    expect(lines.length - 1).toBe(list.total);
    expect(lines.slice(1).every((l) => l.endsWith(';Bonne desserte TP'))).toBe(true);
  });
  it('writes an XLSX of the attributions and refuses an unknown list or no column', async () => {
    const x = await get(`/api/exports/list.xlsx?list=grants&state=all&cols=${encodeURIComponent('id:Id|person:Person|to:To')}`);
    expect(x.status).toBe(200);
    expect(x.type).toContain('spreadsheetml');
    expect((await get('/api/exports/list.csv?list=offers&cols=id:Id')).status).toBe(400);
    expect((await get('/api/exports/list.csv?list=grants&cols=nope:X')).status).toBe(400);
  });
  it('is not for a role that cannot read the list', async () => {
    expect((await get(`/api/exports/list.csv?list=grants&cols=id:Id`, 'desk-viewer')).status).toBe(403);
  });
});
