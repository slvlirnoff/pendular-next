/** Organic simulation run 4 (13 Dec 2026): results day. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

describe('run 4: the HQ 2027 round publishes after a late request', () => {
  it('the check places the late request where the waitlist puts it, and a fresh simulation publishes', { timeout: 30_000 }, async () => {
    const { app } = await openApp(fx);
    const call = async (method: string, path: string, body?: unknown, user = 'desk-mobility') => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    // The round runs at 06:00 on Tue 15 Dec; a request comes in after it.
    await call('POST', '/api/demo/clock', { now: '2026-12-15T07:00:00+01:00' });
    const stored = (await call('GET', '/api/rounds/round-yearly-2027-lhq')).body;
    expect(stored.result.simulationId).toBeTruthy();
    expect((await call('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage' }, 'E-0408')).status).toBe(200);
    // The stored run is stale now: publishing it is refused.
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', { simulationId: stored.result.simulationId, confirmOpenItems: true })).body.error).toBe('simulationChanged');
    const check = (await call('GET', '/api/rounds/round-yearly-2027-lhq/prepublish')).body;
    const late = check.items.find((i: any) => i.kind === 'lateRequest');
    const sim = (await call('POST', '/api/rounds/round-yearly-2027-lhq/simulate', {})).body;
    const lastPlace = sim.round.result.waitlist.length + sim.round.result.late.length;
    expect(late.text.params).toEqual({ n: lastPlace, of: lastPlace });
    const pub = await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', { simulationId: sim.simulationId, confirmOpenItems: true });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
  });
});

describe('run 4: a damage report closed by mistake opens again', () => {
  it('noted, then reopened, with who closed it kept', async () => {
    const { app } = await openApp(fx);
    const call = async (method: string, path: string, body?: unknown, user = 'desk-fleet') => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const noted = await call('POST', '/api/fleet/damage/DR-0002/decide', { action: 'noted' });
    expect(noted.body.status).toBe('noted');
    const back = await call('POST', '/api/fleet/damage/DR-0002/decide', { action: 'reopen' });
    expect(back.status).toBe(200);
    expect(back.body.status).toBe('open');
    expect(back.body.closedBy).toBeUndefined();
    expect(back.body.reopenings).toEqual([expect.objectContaining({ was: 'noted', by: 'desk-fleet', closedBy: 'desk-fleet' })]);
    expect((await call('POST', '/api/fleet/damage/DR-0002/decide', { action: 'reopen' })).status).toBe(409);
  });
});

describe('run 4: an address change is in the person history, with the old address', () => {
  it('lists the move asked and who asked it', async () => {
    const { app } = await openApp(fx);
    const res = await app.request('/api/desk/people/E-0001/history?kind=address', { headers: { 'X-Demo-User': 'desk-mobility' } });
    const h = (await res.json()) as any;
    expect(h.items[0]).toMatchObject({ kind: 'address', by: 'E-0001', text: { key: 'person.hist.address.move.employee', params: { to: 'Rue de Bourg 27, 1003 Lausanne' } } });
    expect(h.items[0].text.params.from).toBeTruthy();
  });
});
