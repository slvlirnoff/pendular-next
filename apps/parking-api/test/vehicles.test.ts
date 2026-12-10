/**
 * K3: declared vehicles and request wishes, on the parking API and the fixture API (`?mock=1`),
 * which share contract/vehicles.ts and must answer the same.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import type { ParkingRequest, Vehicle } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

function api(): Call {
  const app = createApp(fx);
  return async (method, path, user, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}

// E-0008 declares an EV (K5 profiles); Sofia (E-0005) drives her carpool in VD 771 204.
const EV_OWNER = 'E-0008';
/** An EV driver at Renens with no permit and no 2027 request. */
const RENENS_EV_OWNER = 'E-0158';
const SOFIA = 'E-0005';
const INES = 'E-0001';
/** A car declared and no car parking request being decided. */
const NO_PENDING = fx.employees.employees.find((e) => (e.vehicles ?? []).some((v) => v.kind === 'car') && !e.carpool?.optedIn && !fx.seed.requests.some((r) => r.employeeId === e.id && ['submitted', 'needsCheck', 'waitlisted'].includes(r.status)))!.id;

for (const [label, make] of [['parking API', api], ['fixture API (mock mode)', mock]] as const) {
  describe(`vehicles and wishes on the ${label}`, () => {
    it('lists, saves and checks the vehicles; a changed kind loses the desk check', async () => {
      const call = make();
      expect((await call<Vehicle[]>('GET', '/api/me/vehicles', INES)).body).toEqual([{ plate: 'VD 482 117', kind: 'car' }]);
      const saved = await call<Vehicle[]>('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'vd 482 117', kind: 'phev' }, { plate: 'VD1234', kind: 'motorbike' }] });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual([{ plate: 'VD 482 117', kind: 'phev' }, { plate: 'VD 1234', kind: 'motorbike' }]);
      expect((await call<Vehicle[]>('GET', '/api/me/vehicles', INES)).body).toHaveLength(2);
      const bad = await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'nope', kind: 'car' }, { plate: 'VD 1', kind: 'tank' }] });
      expect(bad.status).toBe(400);
    });

    it('refuses to drop the car a carpool driver is opted in with', async () => {
      const call = make();
      const r = await call('PUT', '/api/me/vehicles', SOFIA, { vehicles: [{ plate: 'VD 999 111', kind: 'car' }] });
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toMatch(/carpool profile/);
    });

    it('stores the EV wish and car parks in order on a yearly request, only what fits', async () => {
      const call = make();
      // Sites (10 Dec): the Renens offer has two car parks; a Lausanne one is not kept.
      const r = await call<ParkingRequest>('POST', '/api/me/requests', RENENS_EV_OWNER, { offerId: 'yearly-permit-renens', carParkId: 'prail-renens', declared: { plates: ['VD 576 959'] }, plate: 'VD 576 959', acknowledgedGivesUp: true, wishes: { ev: true, carParkPrefs: ['prail-renens', 'nowhere', 'lhq-garage', 'renens-lot', 'prail-renens'] } });
      expect(r.status).toBe(200);
      expect(r.body.wishes).toEqual({ ev: true, carParkPrefs: ['prail-renens', 'renens-lot'] });
      // A car park of the other site is refused.
      expect((await call('POST', '/api/me/requests', EV_OWNER, { offerId: 'yearly-permit-lhq', carParkId: 'renens-lot', plate: 'VD 196 481', acknowledgedGivesUp: true })).status).not.toBe(200);
      // Ines drives a plain car: no EV wish kept.
      const i = await call<ParkingRequest>('POST', '/api/me/requests', INES, { offerId: 'temporary-medical', carParkId: 'lhq-garage', period: { from: '2026-12-14', to: '2027-01-22' }, plate: 'VD 482 117', acknowledgedGivesUp: true, wishes: { ev: true } });
      expect(i.status).toBe(200);
      expect(i.body.wishes).toBeUndefined();
    });

    it('keeps one car and one motorbike at most (the gate knows one plate)', async () => {
      const call = make();
      const two = await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 482 117', kind: 'car' }, { plate: 'VD 1', kind: 'ev' }] });
      expect(two.status).toBe(400);
      expect(JSON.stringify(two.body)).toMatch(/One car at most/);
      expect((await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 1', kind: 'motorbike' }, { plate: 'VD 2', kind: 'motorbike' }] })).status).toBe(400);
    });

    it('keeps the last car while a car parking request is being decided', async () => {
      const call = make();
      // Ines asks for the 2027 yearly permit (seed, still submitted): her car stays.
      expect(fx.seed.requests.some((r) => r.employeeId === INES && r.offerId === 'yearly-permit-lhq' && r.status === 'submitted')).toBe(true);
      for (const vehicles of [[], [{ plate: 'VD 77', kind: 'motorbike' }]]) {
        const res = await call('PUT', '/api/me/vehicles', INES, { vehicles });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body)).toMatch(/Keep at least one car/);
      }
      // Changing the car is fine.
      expect((await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 88', kind: 'car' }] })).status).toBe(200);
      // Someone with nothing being decided can drop theirs.
      expect((await call('PUT', '/api/me/vehicles', NO_PENDING, { vehicles: [] })).status).toBe(200);
    });

    it('shows the employee their own names on My commute (for "what colleagues see")', async () => {
      const call = make();
      const c = await call<{ employee: { firstName?: string; lastName?: string } }>('GET', '/api/me/commute', SOFIA);
      expect(c.body.employee.firstName).toBe('Sofia');
      expect(c.body.employee.lastName).toBeTruthy();
    });
  });
}
