/**
 * B6 (run 4 fixes Y3, Y8, QW5), on the parking API and the fixture API (`?mock=1`):
 * - Y3: temporary medical parking asks From and Until, at most the offer's longest stay (90 days);
 *   the desk grants it to Until; five days before, the holder is reminded; an extension keeps the
 *   same grant and space and moves its end;
 * - Y8: a last day on a Sunday warns with the working day before; the preview names each grant
 *   with what a yearly subsidy still pays, prorated by day; a PT subsidy offer gives the yearly amount;
 * - QW5: a subsidy grant says its monthly amount and first payslip.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type LeaveResult, type MyGrant, type MyOffer } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, Notification, ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ANNE = 'E-0010'; // PT subsidy 2026 and 2027; knee surgery (logged e-mail)
const MEDICAL = 'temporary-medical';
const cert = (from: string, to: string) => ({ kind: 'medicalCertificate', fileName: 'certificat.pdf', coversPeriod: { from, to } });

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body as never };
  };
}

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`B6 medical, money and leavers on the ${label}`, () => {
    it('Y3: From and Until up to 90 days; attributed to Until; reminded five days before; extended on the same attribution', async () => {
      const call = await open();
      const offer = (await call<MyOffer[]>('GET', '/api/me/offers', ANNE)).body.find((m) => m.offer.id === MEDICAL)!;
      expect(offer.offer.maxStayDays).toBe(90);
      // Too long, or starting yesterday: refused before anything is stored.
      expect((await call('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, period: { from: '2026-12-14', to: '2027-03-31' }, proofs: [cert('2026-12-14', '2027-03-31')] })).status).toBe(400);
      expect((await call('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, period: { from: '2026-12-08', to: '2027-01-22' } })).status).toBe(400);
      const asked = await call<ParkingRequest>('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, carParkId: 'lhq-garage', period: { from: '2026-12-14', to: '2027-01-22' }, proofs: [cert('2026-12-14', '2027-01-22')] });
      expect(asked.status).toBe(200);
      expect(asked.body.period).toEqual({ from: '2026-12-14', to: '2027-01-22' });
      expect(asked.body.status).toBe('needsCheck');
      const dec = await call('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant' });
      expect(dec.status).toBe(200);
      const g = (await call<MyGrant[]>('GET', '/api/me/grants', ANNE)).body.find((x) => x.offerId === MEDICAL)!;
      expect(g).toMatchObject({ from: '2026-12-14', to: '2027-01-22', kind: 'permit' });

      // Five days before the end: one reminder with "Extend".
      await call('POST', '/api/demo/clock', DESK, { now: '2027-01-18T07:00:00+01:00' });
      const news = (await call<Notification[]>('GET', '/api/me/notifications', ANNE)).body;
      const reminder = (Array.isArray(news) ? news : (news as { items: Notification[] }).items).filter((n) => n.grantId === g.id && n.kind === 'reminder');
      expect(reminder).toHaveLength(1);
      expect(reminder[0]!.body.en).toContain('Fri 22 Jan 2027');

      // Extend to 20 Feb with a new certificate: from the day after, the same grant runs on.
      const ext = await call<ParkingRequest>('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, extendsGrantId: g.id, period: { from: '2027-01-01', to: '2027-02-20' }, proofs: [cert('2027-01-23', '2027-02-20')] });
      expect(ext.status).toBe(200);
      expect(ext.body.period).toEqual({ from: '2027-01-23', to: '2027-02-20' });
      // One extension at a time.
      expect((await call('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, extendsGrantId: g.id, period: { from: '2027-01-23', to: '2027-02-10' } })).status).toBe(409);
      expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [ext.body.id], decision: 'grant' })).status).toBe(200);
      const after = (await call<Grant[]>('GET', '/api/me/grants', ANNE)).body.filter((x) => x.offerId === MEDICAL);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: g.id, to: '2027-02-20' });
      expect(after[0]!.endReminderAt).toBeUndefined();
      expect(after[0]!.changes?.at(-1)?.text.key).toBe('grant.change.extended');
    });

    it('Y8: a Sunday last day warns; the preview names the 2027 subsidy with what January pays', async () => {
      const call = await open();
      const res = (await call<LeaveResult>('POST', `/api/employees/${ANNE}/leave`, DESK, { lastDay: '2027-01-31', dryRun: true })).body;
      expect(res.notWorkingDay).toEqual({ why: 'weekend', workingDayBefore: '2027-01-29' });
      const sub = res.named?.find((x) => x.kind === 'grant' && x.from === '2027-01-01');
      expect(sub).toMatchObject({ change: 'ends', on: '2027-01-31', pay: { rateChf: 365, per: 'year', heldChf: 30.45 } });
      const fri = (await call<LeaveResult>('POST', `/api/employees/${ANNE}/leave`, DESK, { lastDay: '2027-01-29', dryRun: true })).body;
      expect(fri.notWorkingDay).toBeUndefined();
    });

    it('QW5: a subsidy attribution says its monthly amount and first payslip; the PT offer gives the yearly amount', async () => {
      const call = await open();
      const gs = (await call<MyGrant[]>('GET', '/api/me/grants', ANNE)).body;
      const next = gs.find((x) => x.offerId === 'pt-subsidy' && x.from === '2027-01-01')!;
      expect(next.pay).toMatchObject({ per: 'year', rateChf: 365, monthlyChf: 30.45, heldChf: 365.4, prorated: false, firstPay: { month: '2027-01', payOn: '2027-01-25' } });
      expect(next.gapBefore).toBeUndefined();
      const lea = (await call<MyOffer[]>('GET', '/api/me/offers', 'E-0002')).body.find((m) => m.offer.type === 'ptSubsidy');
      expect(lea?.yearlyChf).toBeGreaterThan(0);
    });
  });
}
