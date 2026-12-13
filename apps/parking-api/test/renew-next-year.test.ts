/**
 * Run 3 of the organic simulation (13 Dec 2026): a 2026 permit holder who has not asked yet must be able to
 * ask for 2027 while the round is open. "Held" means a grant for the period one would ask for now.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { holdsFor } from '@pareto/parking';
import { openApp } from '../src/app.js';
import { createFixtureApi } from '@pareto/parking/contract';

const fx = loadFixtures();

describe('holdsFor', () => {
  const permit2026 = { offerId: 'yearly-permit-lhq', kind: 'permit', to: '2026-12-31' } as const;
  it('a 2026 permit does not hold the 2027 one', () => {
    expect(holdsFor([permit2026 as never], { id: 'yearly-permit-lhq' }, '2027-01-01')).toBe(false);
    expect(holdsFor([permit2026 as never], { id: 'yearly-permit-lhq' }, '2026-12-10')).toBe(true);
  });
  it('a subsidy given every few years stays held', () => {
    expect(holdsFor([{ offerId: 'bike', kind: 'subsidy', to: '2026-12-31' } as never], { id: 'bike', subsidy: { everyYears: 3 } }, '2027-01-01')).toBe(true);
  });
});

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

  it('mock: a holder whose permit ends this year can ask for next year', async () => {
    const api = createFixtureApi(fx);
    const r = await api.handle({ method: 'GET', url: '/api/me/offers', headers: { 'X-Demo-User': 'E-0002' } });
    expect(r.status).toBe(200);
    const mine = r.body as { offer: { id: string; process: string }; status: string }[];
    const yearly = mine.find((o) => o.offer.id === 'yearly-permit-lhq');
    expect(yearly?.status).not.toBe('held');
  });
});

describe('address ask due before the round closes (sim run 3)', () => {
  it('is never after the close of an open round the person is in', async () => {
    const { askDueOn } = await import('@pareto/parking/contract');
    const rounds = [{ id: 'y', status: 'open', closesAt: '2026-12-14T23:59:00+01:00' }] as never;
    expect(askDueOn('2026-12-16', '2026-12-09', [{ roundId: 'y', status: 'submitted' }] as never, rounds)).toBe('2026-12-14');
    expect(askDueOn('2026-12-16', '2026-12-09', [{ roundId: 'y', status: 'cancelled' }] as never, rounds)).toBe('2026-12-16');
    expect(askDueOn('2026-12-16', '2026-12-09', [], rounds)).toBe('2026-12-16');
  });
});
