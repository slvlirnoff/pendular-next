/**
 * Usage simulation (pilot run 3): an employee whose 2026 yearly permit still runs asks for the
 * 2027 permit while the 2027 yearly round is open (Valérie Girard, E-0408, holds G-00167).
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
type Call = <T = any>(method: string, path: string, body?: unknown, user?: string) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const { app } = await openApp(fx);
  return async (method, path, body, user = 'desk-mobility') => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

beforeAll(() => {
  process.env.PARKING_SNAPSHOT_DIR = mkdtempSync(join(tmpdir(), 'pendular-next-year-'));
});

describe('the 2027 permit for someone whose 2026 permit runs (Valérie Girard, E-0408)', () => {
  const V = 'E-0408';
  const permit = (offers: any[]) => offers.find((o) => o.offer.type === 'yearlyPermit');

  it('can be asked for while the 2027 round is open, goes into that round, and is not asked twice', async () => {
    const call = await real();
    await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    const grants = (await call('GET', '/api/me/grants', undefined, V)).body;
    expect(grants.some((g: any) => g.offerId === 'yearly-permit-lhq' && g.to === '2026-12-31')).toBe(true);

    const before = permit((await call('GET', '/api/me/offers', undefined, V)).body);
    expect(before.status).toBe('eligible');
    expect(before.heldUntil).toBe('2026-12-31');
    expect(before.window.period).toEqual({ from: '2027-01-01', to: '2027-12-31' });

    const sent = await call('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', period: before.window.period, acknowledgedGivesUp: true }, V);
    expect(sent.status).toBe(200);
    expect(sent.body.period).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect(sent.body.roundId).toBe('round-yearly-2027-lhq');

    const after = permit((await call('GET', '/api/me/offers', undefined, V)).body);
    expect(after.status).toBe('requested');
    expect(after.heldUntil).toBe('2026-12-31');
    expect((await call('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', period: before.window.period }, V)).status).toBe(409);
  });

  it('stays held when no round for the next year is open (the demo state before the scenario reopens it)', async () => {
    const call = await real();
    const m = permit((await call('GET', '/api/me/offers', undefined, V)).body);
    expect(m.status).toBe('held');
    expect(m.heldUntil).toBeUndefined();
  });
});
