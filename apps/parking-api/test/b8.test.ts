/**
 * B8 (run 4 Y9, Y12, AG7) on the parking API and the fixture API (`?mock=1`): a visitor's arrival
 * time on the gate list, open day asks on the occupancy grid, the address stories in the seed, and
 * the What if holders per car park.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type ReceptionList, type OccupancyView, type WhatIfResult } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { AddressAsk, AddressChangeRequest, Employee } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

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
  describe(`B8 on the ${label}`, () => {
    it('a visitor booked with an arrival time shows it on the gate list; a bad time is refused', async () => {
      const call = await open();
      expect((await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-14'], part: 'full', visitor: 'Mme Keller', arrival: '9h30' })).status).toBe(400);
      const ok = await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-14'], part: 'full', visitor: 'Mme Keller', arrival: '09:30' });
      expect(ok.status).toBe(200);
      const list = await call<ReceptionList>('GET', '/api/reception/today?carParkId=lhq-garage&date=2026-12-14');
      expect(list.body.rows.find((r) => r.name === 'Mme Keller')).toMatchObject({ from: '09:30' });
    });

    it('the occupancy grid counts the day asks still waiting for their round', async () => {
      const call = await open();
      const v = await call<OccupancyView>('GET', '/api/occupancy?carParkId=lhq-garage&from=2026-12-10&to=2026-12-11');
      expect(v.body.asks?.find((a) => a.date === '2026-12-10')?.n).toBeGreaterThan(50);
    });

    it('AG7: the wrong Payerne pin waits for the desk, the post-box ask is open, the typo is corrected', async () => {
      const call = await open();
      const pending = (await call<AddressChangeRequest[]>('GET', '/api/desk/address-changes?status=pending')).body;
      expect(pending.find((a) => a.employeeId === 'E-0408')).toMatchObject({ kind: 'correction', needsDesk: ['pinMoved'] });
      const asks = (await call<AddressAsk[]>('GET', '/api/desk/address-asks?status=open')).body;
      expect(asks.some((a) => a.employeeId === 'E-0059')).toBe(true);
      const valerie = (await call<{ employee: Employee }>('GET', '/api/employees/E-0408')).body.employee;
      expect(valerie.home.farFromTownKm).toBe(17);
      const manon = (await call<{ employee: Employee }>('GET', '/api/employees/E-0312')).body.employee;
      expect(manon.home.address).toBe('Rue du Lac 103');
      expect(manon.home.confirmed?.by).toBe('desk');
    });

    it('What if: a new permit price names the holders per car park and what each pays more', async () => {
      const call = await open();
      const r = await call<WhatIfResult>('POST', '/api/finance/whatif', DESK, { permitPriceChf: 150 });
      expect(r.status).toBe(200);
      const lhq = r.body.priceHolders?.find((x) => x.carParkId === 'lhq-garage');
      expect(lhq?.holders).toBeGreaterThan(0);
      expect(lhq?.monthlyChangeChf).toBeGreaterThan(0);
    });
  });
}
