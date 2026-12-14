import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { readXlsx, values } from '../../../packages/parking/test/report/readXlsx.js';

const app = createApp(loadFixtures());
const DESK = { 'X-Audit-Reason': 'test', 'X-Demo-User': 'desk-mobility' };
const json = async <T = any>(path: string): Promise<T> => (await (await app.request(path, { headers: DESK })).json()) as T;
const file = async (path: string) => {
  const r = await app.request(path, { headers: DESK });
  return { status: r.status, type: r.headers.get('content-type') ?? '', name: r.headers.get('content-disposition') ?? '', bytes: new Uint8Array(await r.arrayBuffer()) };
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('T10 exports as XLSX and the PDF report', () => {
  it('access list: one sheet per car park, expected times, one line a person and slot', async () => {
    const f = await file('/api/exports/access.xlsx?date=2026-12-09');
    expect(f.status).toBe(200);
    expect(f.type).toBe(XLSX);
    expect(f.name).toContain('access-2026-12-09.xlsx');
    const { sheets } = readXlsx(f.bytes);
    expect(sheets.at(-1)!.name).toBe('Notes');
    const garage = sheets.find((s) => s.name === 'Lausanne HQ garage')!;
    const rows = values(garage).slice(1);
    const gate = await json('/api/occupancy/gate?carParkId=lhq-garage&date=2026-12-09');
    expect(rows).toHaveLength(gate.rows.length);
    // B11-01: no duplicate rows.
    const keys = rows.map((r) => `${r[9]}|${r[5] ?? ''}|${r[7]}`);
    expect(new Set(keys).size).toBe(keys.length);
    // Times are spreadsheet times for staff; a visitor has none.
    const staff = rows.filter((r) => !r[5]);
    expect(staff.every((r) => typeof r[1] === 'number' && r[1] > 0 && r[1] < 1)).toBe(true);
    // Sorted by arrival.
    const arrivals = rows.map((r) => (typeof r[1] === 'number' ? r[1] : 2));
    expect([...arrivals].sort((a, b) => a - b)).toEqual(arrivals);
    expect((await file('/api/exports/access.xlsx?carParkId=nowhere')).status).toBe(404);
  });

  it('R5: access list for a later day, one sheet per car park even when empty; gate list for that day', async () => {
    const parks = (await json('/api/company')).carParks as { id: string; name: string }[];
    const f = await file('/api/exports/access.xlsx?date=2026-12-11');
    const { sheets } = readXlsx(f.bytes);
    expect(sheets.map((x) => x.name)).toEqual([...parks.map((p) => p.name), 'Notes']);
    // Fri 11 Dec: the visitor M. Dupont (run 2, A10-02) is on the gate list and on the workbook.
    const gates = await Promise.all(parks.map((p) => json(`/api/occupancy/gate?carParkId=${p.id}&date=2026-12-11`)));
    expect(gates.every((g) => g.date === '2026-12-11')).toBe(true);
    const visitors = gates.flatMap((g) => g.rows.filter((r: { visitor?: string }) => r.visitor));
    expect(visitors.length).toBeGreaterThan(0);
    const all = sheets.slice(0, -1).flatMap((x) => values(x).slice(1));
    expect(all.length).toBe(gates.reduce((a, g) => a + g.rows.length, 0));
  });

  it('payroll: sums match the CSV and the finance screen', async () => {
    const f = await file('/api/exports/payroll.xlsx?month=2026-11');
    expect(f.type).toBe(XLSX);
    const { sheets } = readXlsx(f.bytes);
    expect(sheets.map((s) => s.name)).toEqual(['Payroll 2026-11', 'Finance summary', 'By cost centre', 'Reconciliation', 'By month', 'Visitors', 'Notes']);
    const pay = values(sheets[0]!);
    const body = pay.slice(1, -1);
    const csv = await (await app.request('/api/exports/payroll.csv?month=2026-11', { headers: DESK })).text();
    const csvLines = csv.trim().split('\n').slice(1);
    expect(body).toHaveLength(csvLines.length);
    const csvNet = csvLines.reduce((a, l) => a + Number(l.split(';')[7]), 0);
    const net = pay.at(-1)![8] as number;
    expect(net).toBeCloseTo(csvNet, 1);
    expect(net).toBeCloseTo(body.reduce((a, r) => a + Number(r[8]), 0), 1);
    const fin = await json('/api/finance?month=2026-11');
    expect(values(sheets[1]!).at(-1)![2]).toBeCloseTo(fin.net.month, 1);
    expect(values(sheets[1]!).at(-1)![3]).toBeCloseTo(fin.net.yearToDate, 1);
    // Visitors: charged to the host's cost centre, not to anyone's pay; totals match the finance line.
    const visitorLine = fin.lines.find((l: { kind: string }) => l.kind === 'visitorCharge').month;
    const vis = values(sheets.find((s) => s.name === 'Visitors')!);
    expect(vis.length).toBeGreaterThan(2);
    expect(vis.at(-1)!.at(-1)).toBeCloseTo(visitorLine, 1);
    expect(vis.slice(1, -1).every((r) => typeof r[5] === 'string' && (r[5] as string).startsWith('CC-'))).toBe(true);
    const cc = values(sheets[2]!);
    const col = cc[0]!.indexOf('Visitor charges');
    expect(col).toBeGreaterThan(0);
    expect(cc.at(-1)![col]).toBeCloseTo(visitorLine, 1);
    expect(cc.at(-1)!.at(-2)).toBeCloseTo(fin.net.month, 1);
    // CHF cells are numbers with the CHF format.
    expect(sheets[0]!.rows[1]![4]).toMatchObject({ t: 'n', s: 5 });
  });

  it('Scope 3: life cycle total matches the A10 rows, direct only is lower', async () => {
    const f = await file('/api/exports/scope3.xlsx?year=2026');
    expect(f.name).toContain('scope3-2026.xlsx');
    const { sheets } = readXlsx(f.bytes);
    const rows = await json<{ tCo2e: number }[]>('/api/exports/scope3?year=2026');
    const total = rows.reduce((a, r) => a + r.tCo2e, 0);
    expect(values(sheets[0]!).at(-1)![4]).toBeCloseTo(total, 1);
    expect(values(sheets[1]!).at(-1)![4] as number).toBeLessThan(total);
    const site = readXlsx((await file('/api/exports/scope3.xlsx?year=2026&siteId=renens')).bytes);
    expect(values(site.sheets[3]!).slice(1, -1).map((r) => r[0])).toEqual(['Renens']);
  });

  it('report PDF: renders from the API data, parking included', async () => {
    const f = await file('/api/exports/report.pdf?year=2026');
    expect(f.status).toBe(200);
    expect(f.type).toBe('application/pdf');
    expect(new TextDecoder().decode(f.bytes.slice(0, 5))).toBe('%PDF-');
    const pages = new TextDecoder('latin1').decode(f.bytes).match(/\/Type \/Page\b/g)?.length ?? 0;
    expect(pages).toBeGreaterThanOrEqual(10);
    expect((await file('/api/exports/report.pdf?year=x')).status).toBe(400);
    const emp = await app.request('/api/exports/report.pdf', { headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': 'E-0001' } });
    expect(emp.status).toBe(403);
  }, 30000);
});
