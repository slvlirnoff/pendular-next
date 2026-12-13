/**
 * Organic usage simulation (S1, S1b, 12 Dec 2026): a named save and restore of the whole demo
 * state, and the start state with the 2027 yearly rounds still open until Mon 14 Dec.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

type Call = <T = any>(method: string, path: string, body?: unknown, user?: string) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const { app } = await openApp(fx);
  return async (method, path, body, user = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

beforeAll(() => {
  process.env.PARKING_SNAPSHOT_DIR = mkdtempSync(join(tmpdir(), 'pendular-sim-test-'));
});

describe('snapshots (S1)', () => {
  it('saves the state with its clock and restores it after the clock moved on', async () => {
    const call = await real();
    const saved = await call('POST', '/api/demo/snapshot', { name: 'day-1' });
    expect(saved.status).toBe(200);
    expect(saved.body.now).toBe('2026-12-09T10:00:00+01:00');
    const before = (await call('GET', '/api/rounds')).body.length;
    await call('POST', '/api/demo/clock', { now: '2026-12-11T16:00:00+01:00' });
    expect((await call('GET', '/api/demo/clock')).body.now).toBe('2026-12-11T16:00:00+01:00');
    const back = await call('POST', '/api/demo/restore', { name: 'day-1' });
    expect(back.status).toBe(200);
    expect((await call('GET', '/api/demo/clock')).body.now).toBe('2026-12-09T10:00:00+01:00');
    expect((await call('GET', '/api/rounds')).body.length).toBe(before);
    expect((await call('GET', '/api/demo/snapshots')).body.map((s: { name: string }) => s.name)).toContain('day-1');
  });

  it('refuses names that are not plain and snapshots that do not exist', async () => {
    const call = await real();
    expect((await call('POST', '/api/demo/snapshot', { name: '../x' })).status).toBe(400);
    expect((await call('POST', '/api/demo/restore', { name: 'nothing-here' })).status).toBe(404);
  });
});

describe('start state open-round-2027 (S1b)', () => {
  it('reopens both 2027 yearly rounds until Mon 14 Dec, with no draft result', async () => {
    const call = await real();
    const r = await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    expect(r.status).toBe(200);
    expect(r.body.rounds.sort()).toEqual(['round-yearly-2027-lhq', 'round-yearly-2027-renens']);
    expect(r.body.requestsTakenBack).toBeGreaterThan(10);
    for (const id of r.body.rounds) {
      const round = (await call('GET', `/api/rounds/${id}`)).body;
      const rd = round.round ?? round;
      expect(rd.status).toBe('open');
      expect(rd.closesAt).toBe('2026-12-14T23:59:00+01:00');
      expect(rd.runsAt).toBe('2026-12-15T06:00:00+01:00');
      expect(rd.result).toBeUndefined();
    }
    expect((await call('GET', '/api/demo/clock')).body.now).toBe('2026-12-09T10:00:00+01:00');
  });

  it('keeps persona requests and the clock runs the rounds on Tue 15 Dec', { timeout: 30_000 }, async () => {
    const call = await real();
    await call('POST', '/api/demo/scenario', { name: 'open-round-2027' });
    const ines = (await call('GET', '/api/me/requests', undefined, 'E-0001')).body;
    expect(JSON.stringify(ines)).toContain('round-yearly-2027-lhq');
    const moved = await call('POST', '/api/demo/clock', { now: '2026-12-15T06:30:00+01:00' });
    expect(moved.body.ran).toEqual(expect.arrayContaining(['round-yearly-2027-lhq', 'round-yearly-2027-renens']));
    const rd = (await call('GET', '/api/rounds/round-yearly-2027-lhq')).body;
    expect((rd.round ?? rd).status).toBe('simulated');
  });

  it('an unknown start state is refused', async () => {
    const call = await real();
    expect((await call('POST', '/api/demo/scenario', { name: 'nope' })).status).toBe(400);
  });
});
