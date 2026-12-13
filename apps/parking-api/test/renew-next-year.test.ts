/**
 * Run 3 of the organic simulation (13 Dec 2026): a 2026 permit holder who has not asked yet must be able to
 * ask for 2027 while the round is open. "Held" means a grant for the period one would ask for now.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

describe('2026 holder asks for 2027 in the open round (API and mock)', () => {
  it('API: the yearly permit is open to ask, and the request is accepted', async () => {
    const { app } = await openApp(fx);
    const call = async (method: string, path: string, body?: unknown, user = 'desk-mobility') => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    const offers = (await call('GET', '/api/me/offers', undefined, 'E-0408')).body as { offer: { id: string }; status: string }[];
    expect(offers.find((o) => o.offer.id === 'yearly-permit-lhq')?.status).toBe('eligible');
    const asked = await call('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq' }, 'E-0408');
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    expect(asked.body.period.from).toBe('2027-01-01');
    // Anne holds a 2027 PT subsidy already: still held.
    const anne = (await call('GET', '/api/me/offers', undefined, 'E-0010')).body as { offer: { id: string }; status: string }[];
    expect(anne.find((o) => o.offer.id === 'pt-subsidy')?.status).toBe('held');
  });

});

