/**
 * P7: payroll month close (M8) and statements (M10). The demo has January to November closed by
 * HR; one PT subsidy was ended after November closed (spot check), so December pays a correction.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';
import { readXlsx, values } from '../../../packages/parking/test/report/readXlsx.js';

const fx = loadFixtures();
const CORRECTED = fx.seed.grants.find((g) => g.changes?.some((c) => c.action === 'end' && c.at > '2026-11-18'))!;

type Res = { status: number; body: any };
function api() {
  const app = createApp(fx);
  return async (path: string, user = 'desk-hr', method = 'GET'): Promise<Res> => {
    const r = await app.request(path, { method, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user } });
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, body: type.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
  };
}

describe('P7 payroll month (API)', () => {
  let call: ReturnType<typeof api>;
  beforeAll(() => {
    call = api();
  });

  it('November is closed with frozen lines; December is open with the company cut-off and pay day', async () => {
    const nov = (await call('/api/payroll/2026-11')).body;
    expect(nov.month).toMatchObject({ status: 'closed', closedBy: 'desk-hr', cutOffOn: '2026-11-18', payOn: '2026-11-25' });
    expect(nov.month.frozen.lines).toBeGreaterThan(100);
    expect(nov.month.lines).toBeUndefined();
    const dec = (await call('/api/payroll/2026-12')).body;
    expect(dec.month).toEqual({ month: '2026-12', status: 'open', cutOffOn: '2026-12-18', payOn: '2026-12-25' });
    expect(dec.totals.previousDeductionsChf).toBe(nov.month.frozen.deductionsChf);
    expect(dec.totals.previousAllowancesChf).toBe(nov.month.frozen.allowancesChf);
  });

  it('changes carry the wage codes from the company config and say why', async () => {
    const dec = (await call('/api/payroll/2026-12')).body;
    expect(dec.changes.length).toBeGreaterThan(0);
    const codes: Record<string, string> = { permitFee: '5410', occasionalFee: '5420', releaseCredit: '6110', closureCredit: '6115', ptSubsidy: '6120', bikeSubsidy: '6130', mobilityBudget: '6140' };
    for (const c of dec.changes) {
      expect(c.wageCode).toBe(codes[c.kind]);
      expect(c.why.key).toMatch(/^payroll\.why\./);
      if (c.kind !== 'occasionalFee' && c.kind !== 'releaseCredit') expect(c.previousChf).not.toBe(c.chf);
    }
    // Employee side: a fee is negative, a subsidy positive.
    const fee = dec.changes.find((c: any) => c.kind === 'occasionalFee' && c.chf !== 0);
    expect(fee.chf).toBeLessThan(0);
  });

  it('a decision after November closed is a correction line in December, not a change to November', async () => {
    const dec = (await call('/api/payroll/2026-12')).body;
    const corr = dec.corrections.find((c: any) => c.employeeId === CORRECTED.employeeId);
    expect(corr).toMatchObject({ kind: 'ptSubsidy', wageCode: '6120', correctionOf: '2026-11', why: { key: 'payroll.why.correctionEnded', params: { month: '2026-11', date: '2026-11-16' } } });
    // November paid the full month; half of it (16 to 30 Nov) comes back.
    expect(corr.previousChf).toBeGreaterThan(0);
    expect(corr.chf).toBeCloseTo(-corr.previousChf / 2, 1);
    const st = (await call('/api/me/statement', CORRECTED.employeeId)).body;
    const line = st.months[0].lines.find((l: any) => l.correctionOf === '2026-11');
    expect(line.text.en).toBe('Correction for November: PT subsidy');
    expect(line.chf).toBe(corr.chf);
    expect(st.months.find((m: any) => m.month === '2026-11').lines[0].chf).toBe(corr.previousChf);
  });

  it('yearly totals per person add up to their statement', async () => {
    const rows = (await call('/api/payroll/year/2026')).body as any[];
    expect(rows.length).toBeGreaterThan(100);
    const r = rows.find((x) => x.employeeId === 'E-0010')!;
    const byKind = Object.values(r.byKind as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(byKind).toBeCloseTo(r.subsidiesChf - r.feesChf, 2);
    const st = (await call('/api/desk/people/E-0010/statement?year=2026')).body;
    expect(st.totals.netChf).toBeCloseTo(r.subsidiesChf - r.feesChf, 2);
    expect(st.totals.receivedChf).toBeCloseTo(r.subsidiesChf, 2);
    expect(st.months.length).toBeGreaterThan(1);
    expect(st.months[0].month > st.months[1].month).toBe(true);
  });

  it('who may close: HR only (ROLE_ACCESS); not the mobility manager, finance or an employee; months close once and in order', async () => {
    const c = api();
    expect((await c('/api/payroll/2026-12/close', 'desk-finance', 'POST')).status).toBe(403);
    expect((await c('/api/payroll/2026-12/close', 'desk-mobility', 'POST')).status).toBe(403);
    expect((await c('/api/payroll/2026-12/close', 'E-0001', 'POST')).status).toBe(403);
    expect((await c('/api/payroll/2027-01/close', 'desk-hr', 'POST')).status).toBe(409);
    expect((await c('/api/payroll/2026-11/close', 'desk-hr', 'POST')).body.error).toBe('alreadyClosed');
    const before = (await c('/api/payroll/2026-12')).body;
    const closed = await c('/api/payroll/2026-12/close', 'desk-hr', 'POST');
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ month: '2026-12', status: 'closed', closedBy: 'desk-hr', frozen: { deductionsChf: before.totals.deductionsChf, allowancesChf: before.totals.allowancesChf } });
    expect((await c('/api/payroll/2026-12/close', 'desk-hr', 'POST')).body.error).toBe('alreadyClosed');
    // The correction is paid in December now: January has none.
    expect((await c('/api/payroll/2027-01')).body.corrections).toEqual([]);
    // HR stays read only elsewhere.
    expect((await c('/api/offers', 'desk-hr', 'POST')).status).toBe(403);
  });

  it('exports in the payroll system layout, changes only', async () => {
    const f = await call('/api/exports/payroll.xlsx?month=2026-12&layout=abacus&changesOnly=true');
    expect(f.status).toBe(200);
    const { sheets } = readXlsx(f.body);
    expect(sheets[0]!.name).toBe('Changes 2026-12');
    const rows = values(sheets[0]!);
    expect(rows[0]!.slice(0, 4)).toEqual(['MA-Nr', 'Name', 'Lohnart', 'Betrag']);
    const dec = (await call('/api/payroll/2026-12')).body;
    const changed = new Set([...dec.changes, ...dec.corrections].map((c: any) => c.employeeId));
    const people = new Set(rows.slice(1, -1).map((r) => r[0]));
    expect([...people].every((p) => changed.has(p))).toBe(true);
    expect(rows.some((r) => r[0] === CORRECTED.employeeId && String(r[6]).includes('correction for 2026-11'))).toBe(true);
    const sap = await call('/api/exports/payroll.xlsx?month=2026-12&layout=sap');
    expect(values(readXlsx(sap.body).sheets[0]!)[0]!.slice(0, 3)).toEqual(['PERNR', 'LGART', 'BETRG']);
    expect((await call('/api/exports/payroll.xlsx?month=2026-12&layout=nope')).status).toBe(400);
    // Without the new parameters the T10 workbook is unchanged (first sheet: payroll per person).
    expect(readXlsx((await call('/api/exports/payroll.xlsx?month=2026-12')).body).sheets[0]!.name).toBe('Payroll 2026-12');
  });
});

describe('P7 mock mode gives the API’s payroll figures', () => {
  it('same December view, year rows and statement; close works the same', async () => {
    const real = api();
    const mock = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const m = async (path: string, user = 'desk-hr', method = 'GET') => (await mock.handle({ method, url: path, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user } })) as { status: number; body: any };
    expect((await m('/api/payroll/2026-12')).body).toEqual((await real('/api/payroll/2026-12')).body);
    expect((await m('/api/payroll/year/2026')).body).toEqual((await real('/api/payroll/year/2026')).body);
    expect((await m('/api/me/statement', CORRECTED.employeeId)).body).toEqual((await real('/api/me/statement', CORRECTED.employeeId)).body);
    expect((await m('/api/payroll/2026-12/close', 'desk-finance', 'POST')).status).toBe(403);
    const closed = await m('/api/payroll/2026-12/close', 'desk-hr', 'POST');
    expect(closed.status).toBe(200);
    expect(closed.body.lines).toBeUndefined();
    expect((await m('/api/payroll/2026-12')).body.month.status).toBe('closed');
  });
});
