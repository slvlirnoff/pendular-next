/**
 * Usage simulation, Claire on Mon 14 Dec (open-round-2027): the pre-publish check said "nothing to
 * clear" while Marta Pereira's yearly request (address not found) was left out of the Lausanne
 * round, and moving the round's dates with a new results day put the close back the first time.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { campaignOf, campaignWithResults, roundDatesOf, type PrepublishCheck } from '@pareto/parking/contract';
import type { Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const ROUND = 'round-yearly-2027-lhq';
const MARTA = 'R-01027';

async function open() {
  const api = await openApp(fx);
  const call = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await api.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  expect((await call('POST', '/api/demo/scenario', { name: 'open-round-2027' })).status).toBe(200);
  return { call, db: api.service.db };
}

beforeAll(() => {
  process.env.PARKING_SNAPSHOT_DIR = mkdtempSync(join(tmpdir(), 'pendular-claire-'));
});

describe('pre-publish check lists every request left out of the round', () => {
  it('names a request whose address was not found, keeps proofs to check, and publish leaves both as they are', async () => {
    const { call, db } = await open();
    const before = db.get('requests', MARTA)!;
    expect(before.inbox).toContain('addressFailed');
    expect(before.roundId).toBeUndefined();
    const sim = await call<{ simulationId: string; round: Round }>('POST', `/api/rounds/${ROUND}/simulate`, {});
    const everyone = [...sim.body.round.result!.tiers.flatMap((t) => t.placements), ...sim.body.round.result!.waitlist];
    expect(everyone.some((p) => p.requestId === MARTA)).toBe(false);

    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.clear).toBe(false);
    const marta = check.items.find((i) => i.requestId === MARTA);
    expect(marta?.kind).toBe('addressToFix');
    expect(marta?.text.key).toBe('prepublish.addressToFix');
    expect(marta?.text.fallback).toMatch(/not in the round until the address is fixed/);
    expect(check.counts.addressToFix).toBe(1);
    expect(check.items.find((i) => i.requestId === 'R-00609')?.kind).toBe('proofToCheck');
    // The Renens round does not list a Lausanne request.
    const renens = (await call<PrepublishCheck>('GET', '/api/rounds/round-yearly-2027-renens/prepublish')).body;
    expect(renens.items.some((i) => i.requestId === MARTA)).toBe(false);

    expect((await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.body.simulationId })).status).toBe(409);
    expect((await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.body.simulationId, confirmOpenItems: true })).status).toBe(200);
    const after = db.get('requests', MARTA)!;
    expect(after.status).toBe(before.status);
    expect(after.inbox).toContain('addressFailed');
    expect(after.decision).toEqual(before.decision);
  }, 60_000);
});

describe('moving a round’s dates with a new results day (desk RoundDates)', () => {
  it('keeps the new closing day when the results day is saved from the round the dates PUT returned', async () => {
    const { call } = await open();
    const original = (await call<Round>('GET', `/api/rounds/${ROUND}`)).body;
    const round: Round = (original as any).round ?? original;
    expect(campaignOf(round).dates.find((d) => d.step === 'close')?.on).toBe('2026-12-14');
    const moved = await call<Round>('PUT', `/api/rounds/${ROUND}/dates`, {
      opensAt: round.opensAt,
      closesAt: '2026-12-17T23:59:00+01:00',
      runsAt: '2026-12-18T06:00:00+01:00',
      covers: round.covers,
    });
    expect(moved.status).toBe(200);
    expect(campaignOf(moved.body).dates.find((d) => d.step === 'close')?.on).toBe('2026-12-17');

    // What the screen did before: the campaign read before the save still closed on 14 Dec and moved the close back.
    expect(campaignWithResults(round, '2026-12-21').dates.find((d) => d.step === 'close')?.on).toBe('2026-12-14');

    const saved = await call('PUT', `/api/rounds/${ROUND}/campaign`, campaignWithResults(moved.body, '2026-12-21'));
    expect(saved.status).toBe(200);
    const now = (await call<Round>('GET', `/api/rounds/${ROUND}`)).body;
    const r: Round = (now as any).round ?? now;
    expect(r.closesAt).toBe('2026-12-17T23:59:00+01:00');
    expect(r.runsAt).toBe('2026-12-18T06:00:00+01:00');
    expect(roundDatesOf(r).resultsOn).toBe('2026-12-21');
  }, 60_000);
});
